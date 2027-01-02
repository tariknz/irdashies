// The replay source: a recorded tape standing in for LMU's shared memory.
//
// Links against the same lmu_node.cc as the production addon, so a tape goes
// through the real snapshot-to-JS conversion rather than a mock of it.
//
// Configured out of band, like the iRacing replay launcher:
//   IRDASHIES_LMU_REPLAY        tape path
//   IRDASHIES_LMU_REPLAY_SPEED  playback speed, 0.25 to 100
//   IRDASHIES_LMU_REPLAY_LOOP   "1" to restart at the end
//
// The reader and its position are per-instance, which matters more here than
// for shared memory: a tape has a read cursor, so two instances sharing one
// would each consume frames the other expected to see.

#include "../lmu_source.h"
#include "lmu_tape.h"

#include <chrono>
#include <cstdlib>
#include <memory>
#include <map>
#include <string>

namespace irdashies::lmu {
namespace {

using irdashies::lmu_replay::LmuSessionTracker;
using irdashies::lmu_replay::RecordKind;
using irdashies::lmu_replay::TapeReader;
using irdashies::lmu_replay::TapeReadResult;
using irdashies::lmu_replay::TapeRecordHeader;

constexpr double kMinSpeed = 0.25;
constexpr double kMaxSpeed = 100.0;

std::uint64_t nowMicros() {
  using namespace std::chrono;
  return static_cast<std::uint64_t>(
      duration_cast<microseconds>(steady_clock::now().time_since_epoch())
          .count());
}

std::string envOrEmpty(const char* name) {
#ifdef _WIN32
  char* value = nullptr;
  std::size_t size = 0;
  if (_dupenv_s(&value, &size, name) != 0 || value == nullptr) return {};
  std::string result(value);
  std::free(value);
  return result;
#else
  const char* value = std::getenv(name);
  return value == nullptr ? std::string{} : std::string{value};
#endif
}

}  // namespace

struct LmuSource::Impl {
  std::unique_ptr<TapeReader> reader;
  LMUObjectOut pending{};
  LMUObjectOut latest{};
  bool hasLatest = false;
  bool hasPending = false;
  /** Set by a Disconnect record, so the player reports the sim going away. */
  bool disconnected = false;
  bool exhausted = false;
  /**
   * Set when a tape runs out and is not looping, and deliberately kept across
   * close() and open().
   *
   * The bridge treats the end of a tape as the sim disconnecting, and a
   * disconnect is followed by stop() and start() -- which closed the source
   * and opened it again. close() cleared `exhausted`, so open() read the tape
   * from its first record and playback began over. Every tape therefore
   * looped, and IRDASHIES_LMU_REPLAY_LOOP=0 and the launcher's --loop flag
   * made no difference at all.
   */
  bool finished = false;
  double speed = 1.0;
  bool loop = false;
  std::uint64_t startedAtMicros = 0;
  std::uint64_t pendingAtMicros = 0;
  struct RestEntry {
    std::string body;
    std::uint64_t revision;
  };
  /**
   * Latest recorded body per REST path and session provenance.
   *
   * A tape's REST records are interleaved with its snapshots, so the app sees
   * whatever had most recently been served at that point in the recording --
   * which is what the live poller would have been holding too. Records are
   * scoped by provenance so a late record from the previous session cannot
   * overwrite the current one, while one captured just before the new
   * session's first snapshot is already visible when that snapshot arrives.
   */
  std::map<std::string, std::map<std::uint32_t, RestEntry>> restBodies;
  LmuSessionTracker sessionTracker;
  /** Session of the snapshot last published to the reader. */
  std::uint32_t currentSession = 0;
  /** Session of the snapshot read ahead but not yet due. */
  std::uint32_t pendingSession = 0;
  std::uint64_t nextRestRevision = 0;

  const RestEntry* selectedRest(
      const std::string& path,
      std::uint32_t& provenance) const {
    const auto bySession = restBodies.find(path);
    if (bySession == restBodies.end()) return nullptr;
    if (currentSession != 0) {
      const auto found = bySession->second.find(currentSession);
      if (found != bySession->second.end()) {
        provenance = currentSession;
        return &found->second;
      }
    }
    // Session-less records (baked replay metadata, older fixture tapes).
    const auto legacy = bySession->second.find(0);
    if (legacy == bySession->second.end()) return nullptr;
    provenance = 0;
    return &legacy->second;
  }

  /** Reads the next snapshot record, skipping the bookkeeping ones. */
  bool advance() {
    if (!reader) return false;

    while (true) {
      TapeRecordHeader record{};
      std::string error;
      std::string restPath;
      std::string restBody;
      const auto result =
          reader->readNext(record, pending, restPath, restBody, error);

      if (result == TapeReadResult::Error) {
        exhausted = true;
        return false;
      }
      if (result == TapeReadResult::EndOfFile) {
        if (!loop || !reader->rewind(error)) {
          exhausted = true;
          finished = true;
          return false;
        }
        // A loop boundary is a disconnect: the app sees the session end and a
        // new one begin, which is what a restarted recording actually is.
        startedAtMicros = nowMicros();
        sessionTracker.reset();
        currentSession = 0;
        pendingSession = 0;
        disconnected = true;
        return false;
      }

      const auto kind = static_cast<RecordKind>(record.kind);
      if (kind == RecordKind::Disconnect) {
        disconnected = true;
        return false;
      }
      if (kind == RecordKind::End) {
        if (!loop || !reader->rewind(error)) {
          exhausted = true;
          finished = true;
          return false;
        }
        startedAtMicros = nowMicros();
        sessionTracker.reset();
        currentSession = 0;
        pendingSession = 0;
        disconnected = true;
        return false;
      }
      if (kind == RecordKind::Keyframe || kind == RecordKind::Delta) {
        pendingAtMicros = record.elapsedMicros;
        hasPending = true;
        // Only `capture()` publishes the snapshot, so only it moves the REST
        // selection on to the new session; this is a lookahead until then.
        pendingSession = sessionTracker.observe(pending.scoring.scoringInfo);
        return true;
      }
      if (kind == RecordKind::Rest) {
        // Older tapes carry no provenance; attribute them to the session
        // playing when the record was consumed.
        const std::uint32_t session =
            record.flags != 0 ? record.flags : currentSession;
        const RestEntry entry{restBody, ++nextRestRevision};
        restBodies[restPath][session] = entry;
        // Their recorder wrote a body once however many sessions it stood for,
        // so it stays the fallback for the sessions that follow. Served with
        // no provenance, which is what keeps a reset task from accepting it.
        if (record.flags == 0) restBodies[restPath][0] = entry;
        continue;
      }
      // Any other kind is bookkeeping; keep reading.
    }
  }
};

LmuSource::LmuSource() : impl_(std::make_unique<Impl>()) {}

LmuSource::~LmuSource() = default;

bool LmuSource::open() {
  if (impl_->reader) return true;
  // A tape that has already run out does not start over. The bridge reconnects
  // after a disconnect, and the end of a tape is a disconnect, so without this
  // every tape looped no matter what the loop setting said.
  if (impl_->finished) return false;

  const std::string path = envOrEmpty("IRDASHIES_LMU_REPLAY");
  if (path.empty()) return false;

  auto reader = std::make_unique<TapeReader>();
  std::string error;
  if (!reader->open(path, error)) return false;

  const std::string speed = envOrEmpty("IRDASHIES_LMU_REPLAY_SPEED");
  if (!speed.empty()) {
    const double parsed = std::atof(speed.c_str());
    if (parsed >= kMinSpeed && parsed <= kMaxSpeed) impl_->speed = parsed;
  }
  impl_->loop = envOrEmpty("IRDASHIES_LMU_REPLAY_LOOP") == "1";

  impl_->reader = std::move(reader);
  impl_->startedAtMicros = nowMicros();
  impl_->hasPending = false;
  impl_->hasLatest = false;
  impl_->disconnected = false;
  impl_->exhausted = false;
  return true;
}

void LmuSource::close() {
  impl_->reader.reset();
  impl_->hasPending = false;
  impl_->hasLatest = false;
  impl_->disconnected = false;
  impl_->exhausted = false;
  // Not `finished`: that is the whole point of it. A tape that has run out
  // stays run out, rather than starting over the next time the bridge
  // reconnects.
  impl_->restBodies.clear();
  impl_->sessionTracker.reset();
  impl_->currentSession = 0;
  impl_->pendingSession = 0;
}

bool LmuSource::capture(LMUObjectOut& out) {
  if (!impl_->reader || impl_->exhausted) return false;

  if (impl_->disconnected) {
    // Reported once, then playback carries on with whatever follows.
    impl_->disconnected = false;
    impl_->hasLatest = false;
    return false;
  }

  if (!impl_->hasPending && !impl_->advance()) {
    impl_->hasLatest = false;
    return false;
  }

  // Hold the frame until its recorded moment comes round, so a tape plays at
  // the cadence it was captured at rather than as fast as it can be read.
  const std::uint64_t elapsed = nowMicros() - impl_->startedAtMicros;
  const auto due = static_cast<std::uint64_t>(
      static_cast<double>(impl_->pendingAtMicros) / impl_->speed);
  if (elapsed < due) {
    // Shared memory keeps the last snapshot readable between updates. A tape
    // does too: waiting for the next recorded frame is not a disconnect.
    if (!impl_->hasLatest) return false;
    out = impl_->latest;
    return true;
  }

  out = impl_->pending;
  impl_->latest = out;
  impl_->hasLatest = true;
  impl_->hasPending = false;
  impl_->currentSession = impl_->pendingSession;
  return true;
}

bool LmuSource::restBody(const std::string& path, std::string& out) const {
  std::uint32_t provenance = 0;
  const auto* entry = impl_->selectedRest(path, provenance);
  if (!entry) return false;
  out = entry->body;
  return true;
}

bool LmuSource::restRevision(
    const std::string& path,
    std::uint64_t& out) const
{
  std::uint32_t provenance = 0;
  const auto* entry = impl_->selectedRest(path, provenance);
  if (!entry) return false;
  out = entry->revision;
  return true;
}

bool LmuSource::restSession(const std::string& path, std::uint32_t& out) const {
  std::uint32_t provenance = 0;
  const auto* entry = impl_->selectedRest(path, provenance);
  if (!entry) return false;
  out = provenance;
  return true;
}

bool LmuSource::isLive(const LMUObjectOut& snapshot) const {
  // The window the tape recorded is long gone, so the live check cannot apply.
  // A tape is live while it still has frames to give.
  (void)snapshot;
  return impl_->reader != nullptr && !impl_->exhausted;
}

}  // namespace irdashies::lmu
