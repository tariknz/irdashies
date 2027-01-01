// Records and inspects LMU shared-memory tapes.
//
// The LMU analogue of irsdk_replay. It is deliberately smaller: LMU publishes
// one fixed struct rather than iRacing's variable-header triple buffer, so a
// tape is a sequence of whole snapshots and there is no schema to carry.
//
// Playback is not here. The iRacing tool can republish into an isolated
// shared-memory mapping because the reader is the SDK; for LMU the reader is
// our own addon, so the tape is played in-process by lmu_tape_node instead.

#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <cmath>
#include <csignal>
#include <cstddef>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <iostream>
#include <iterator>
#include <map>
#include <mutex>
#include <regex>
#include <set>
#include <sstream>
#include <string>
#include <thread>
#include <vector>

#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>

#include "lmu_rest_http.h"
#include "lmu_tape.h"

namespace {

using irdashies::lmu_replay::HttpResult;
using irdashies::lmu_replay::RecordKind;
using irdashies::lmu_replay::LmuSessionTracker;
using irdashies::lmu_replay::TapeReader;
using irdashies::lmu_replay::TapeReadResult;
using irdashies::lmu_replay::TapeRecordHeader;
using irdashies::lmu_replay::TapeWriter;

/** The same object the production addon maps; see lmu_node.cc. */
const wchar_t* kMappingName = L"LMU_Data";

std::atomic<bool> gStopRequested{false};
/** Session generation from the main capture loop, read by the REST thread. */
std::atomic<std::uint32_t> gRecorderSession{0};

BOOL WINAPI consoleHandler(DWORD signal) {
  if (signal == CTRL_C_EVENT || signal == CTRL_BREAK_EVENT ||
      signal == CTRL_CLOSE_EVENT) {
    gStopRequested = true;
    return TRUE;
  }
  return FALSE;
}

std::uint64_t nowMicros() {
  using namespace std::chrono;
  return static_cast<std::uint64_t>(
      duration_cast<microseconds>(steady_clock::now().time_since_epoch())
          .count());
}

struct Options {
  std::string command;
  /**
   * The single path the one-path commands take, whichever flag named it.
   *
   * Kept so record, inspect and fixture read exactly as they did. anonymise is
   * the only command that needs two, and it uses the fields below.
   */
  std::string path;
  std::string inputPath;
  std::string outputPath;
  /** anonymise: the file of replacement names, one per line. */
  std::string namesPath;
  /**
   * anonymise: extra literals to scrub, as from=to or just from.
   *
   * For a spelling the derivation does not predict, and for cleaning a tape
   * whose snapshots are already anonymised -- there the original name is gone,
   * so nothing can be derived from it and the literal has to be given.
   */
  std::vector<std::pair<std::string, std::string>> alsoScrub;
  /**
   * anonymise: the app's driver-rating cache, baked into the tape.
   *
   * Empty means the default location is tried and a missing file is not an
   * error -- a tape without ratings replays exactly as it did before, just
   * without badges.
   */
  std::string ratingsPath;
  /** anonymise: set by --no-ratings, to skip baking them in at all. */
  bool bakeRatings = true;
  double durationSeconds = 0.0;
  std::uint32_t pollMillis = 10;
  std::uint32_t frames = 240;
  /** REST poll cadence while recording; 0 disables REST capture entirely. */
  std::uint32_t restIntervalMillis = 200;
  std::string restHost = "127.0.0.1";
  std::uint16_t restPort = 6397;
};

bool parseOptions(int argc, char** argv, Options& options, std::string& error) {
  if (argc < 2) {
    error =
        "Usage: lmu_replay <record|inspect|fixture|anonymise> [options]";
    return false;
  }
  options.command = argv[1];

  for (int i = 2; i < argc; ++i) {
    const std::string arg = argv[i];
    const bool hasNext = i + 1 < argc;
    if (arg == "--input" && hasNext) {
      options.inputPath = argv[++i];
      if (options.path.empty()) options.path = options.inputPath;
    } else if (arg == "--output" && hasNext) {
      options.outputPath = argv[++i];
      if (options.path.empty()) options.path = options.outputPath;
    } else if (arg == "--ratings" && hasNext) {
      options.ratingsPath = argv[++i];
    } else if (arg == "--no-ratings") {
      options.bakeRatings = false;
    } else if (arg == "--names" && hasNext) {
      options.namesPath = argv[++i];
    } else if (arg == "--also-scrub" && hasNext) {
      const std::string value = argv[++i];
      const auto split = value.find('=');
      if (split == std::string::npos) {
        // No replacement given, so the name pool supplies one. Marked with an
        // empty target and resolved once the pool exists.
        options.alsoScrub.emplace_back(value, std::string());
      } else {
        options.alsoScrub.emplace_back(
            value.substr(0, split), value.substr(split + 1));
      }
    } else if (arg == "--duration" && hasNext) {
      options.durationSeconds = std::atof(argv[++i]);
    } else if (arg == "--poll" && hasNext) {
      options.pollMillis = static_cast<std::uint32_t>(std::atoi(argv[++i]));
    } else if (arg == "--frames" && hasNext) {
      options.frames = static_cast<std::uint32_t>(std::atoi(argv[++i]));
    } else if (arg == "--rest-interval" && hasNext) {
      options.restIntervalMillis =
          static_cast<std::uint32_t>(std::atoi(argv[++i]));
    } else if (arg == "--rest-host" && hasNext) {
      options.restHost = argv[++i];
    } else if (arg == "--rest-port" && hasNext) {
      options.restPort = static_cast<std::uint16_t>(std::atoi(argv[++i]));
    } else if (arg == "--no-rest") {
      options.restIntervalMillis = 0;
    } else {
      error = "Unrecognised argument: " + arg;
      return false;
    }
  }

  if (options.command == "anonymise") {
    if (options.inputPath.empty() || options.outputPath.empty()) {
      error = "anonymise needs both --input and --output";
      return false;
    }
    if (options.inputPath == options.outputPath) {
      // Rewriting in place would read from a file the writer has already
      // truncated, so the tape would be destroyed rather than anonymised.
      error = "--output must differ from --input";
      return false;
    }
    if (options.namesPath.empty()) {
      error = "anonymise needs --names, a file of replacement names";
      return false;
    }
  } else if (options.path.empty()) {
    error = "An --output (record, fixture) or --input (inspect) path is required";
    return false;
  }
  if (options.pollMillis == 0) options.pollMillis = 1;
  return true;
}

/**
 * Paths polled while recording.
 *
 * Must stay in step with LMU_REST_TASKS in src/app/lmu/rest/tasks.ts, which is
 * the source of truth for what the app reads. A path recorded but unread is
 * harmless; a path read but never recorded replays as pending forever, which
 * is why this list errs towards recording everything.
 *
 * That used to be a comment and nothing more, and the list duly drifted: the
 * nationalities task was added to the app and not here, so every replay was
 * missing driver flags with nothing to say why. rest/recorderParity.spec.ts
 * now reads this array and fails when the two disagree.
 */
const char* kRestPaths[] = {
    "/rest/strategy/pitstop-estimate",
    "/rest/garage/UIScreen/RepairAndRefuel",
    "/rest/sessions",
    "/rest/sessions/weather",
    "/rest/garage/UIScreen/CarSetupOverview",
    // Driver nationalities, and the only source of them. Absent outside
    // multiplayer, where it answers 404 and simply records nothing -- which
    // is correct, since an offline session has no nationalities either.
    "/rest/multiplayer/teams",
    // The session's tyre compounds in index order, which is what turns a
    // per-wheel compound index into a name. Without it a replay shows the
    // right compounds in the wrong colours.
    "/rest/garage/UIScreen/TireManagement",
    // The entrant each driver races for, which shared memory has no field
    // for. Without it a replay shows the season-suffixed name parsed out of
    // the entry name rather than the team's own.
    "/rest/watch/standings",
    // Which car the spectator camera is on. Shared memory has no camera
    // field, so without this a replay of a spectated session shows the
    // viewer's own empty slot rather than the car being watched.
    "/rest/watch/focus",
    // Where the player is -- driving, paused, at the monitor, out of any
    // session -- which decides in-car and in-session. Its errors are answers
    // too, so they are recorded as well; see restFailureBody. A tape without
    // it falls back to shared memory.
    "/rest/sessions/GetGameState",
    "/rest/watch/trackmap",
};

/** The one path whose errors are answers, and whose body moves every poll. */
const char* const kGameStatePath = "/rest/sessions/GetGameState";

/**
 * The key a recorded GetGameState failure is wrapped in. Must match
 * TAPE_REST_FAILURE_KEY in src/app/lmu/rest/tapeTransport.ts, which unwraps
 * it; rest/recorderParity.spec.ts checks that the two agree.
 */
const char* const kRestFailureKey = "irdashiesRestFailure";

std::string jsonEncoded(
    const std::string& text,
    bool escapeNonAscii,
    bool upperHex);

/**
 * A failed GetGameState request, as a tape body.
 *
 * Its failures say where the player is -- 404 outside a game, an
 * `unavailable` body outside a session -- and a tape keeping only successes
 * held the last in-session state for ever once the session ended, so a replay
 * kept the player in the car. A tape stores bodies and no statuses, so the
 * failure goes in a body of its own that the replay's transport hands the
 * poller as the failure it was.
 */
std::string restFailureBody(
    const char* reason,
    int status,
    const std::string& body) {
  std::string out = std::string("{\"") + kRestFailureKey + "\":{\"reason\":\"" +
                    reason + "\"";
  if (status != 0) out += ",\"status\":" + std::to_string(status);
  out += ",\"body\":\"" + jsonEncoded(body, false, false) + "\"}}";
  return out;
}

/**
 * A top-level string field, or empty if there is none.
 *
 * Enough for the one field it is used for, without a JSON parser: the
 * recorder only needs to tell one GetGameState from the next.
 */
std::string jsonStringField(const std::string& body, const char* field) {
  const std::string key = std::string("\"") + field + "\"";
  auto at = body.find(key);
  if (at == std::string::npos) return {};
  at += key.size();
  const auto skipSpace = [&]() {
    while (at < body.size() &&
           (body[at] == ' ' || body[at] == '\t' || body[at] == '\r' ||
            body[at] == '\n')) {
      ++at;
    }
  };
  skipSpace();
  if (at >= body.size() || body[at] != ':') return {};
  ++at;
  skipSpace();
  if (at >= body.size() || body[at] != '"') return {};
  const auto end = body.find('"', at + 1);
  if (end == std::string::npos) return {};
  return body.substr(at + 1, end - at - 1);
}

/**
 * What decides whether a body is worth a record: the body itself, except for
 * GetGameState.
 *
 * That one carries the time of day, so it differs on every poll, and recorded
 * whole a two-hour tape held 36,000 copies of the same few states. Its state
 * is all the app reads from it, so a change of state is what earns a record.
 */
std::string restRecordKey(const char* path, const std::string& body) {
  if (std::strcmp(path, kGameStatePath) != 0) return body;
  const std::string state = jsonStringField(body, "MultiStintState");
  return state.empty() ? body : "MultiStintState:" + state;
}

struct PendingRest {
  std::string path;
  std::string body;
  std::uint64_t elapsedMicros;
  std::uint32_t sessionId;
};

/**
 * REST responses captured but not yet written.
 *
 * Polled on its own thread for one reason: the capture loop runs every 10 ms
 * and a loopback connect that fails can take a second, which would cost ~100
 * frames of the recording. Only the main thread ever touches the TapeWriter,
 * so the queue is the whole of the shared state and the writer needs no lock.
 */
std::mutex gRestMutex;
std::vector<PendingRest> gRestQueue;

/**
 * Fetches each path until stopped, queueing a record only when a body changes.
 *
 * Unchanged bodies are dropped here rather than written and deduplicated
 * later: at a 200 ms poll over a four-path set, most responses are identical
 * to the one before, and storing them all would bloat a tape for nothing.
 * "Changed" is by restRecordKey, which for GetGameState is its state, and the
 * session generation is part of the key so an unchanged body is still worth
 * one record in a new session.
 */
void restCaptureLoop(
    const std::string& host,
    std::uint16_t port,
    int intervalMs,
    int timeoutMs,
    std::uint64_t startedAt) {
  std::string startupError;
  if (!irdashies::lmu_replay::httpStartup(startupError)) {
    std::cerr << "REST capture disabled: " << startupError << "\n";
    return;
  }

  std::map<std::string, std::map<std::uint32_t, std::string>> lastKey;
  bool announced = false;
  bool reportedAbsent = false;

  // Queues a body unless it says nothing the last one for its path and
  // session generation did not. The generation is part of the key, so an
  // unchanged body still earns one record in a new session.
  const auto record = [&](
                         const char* path,
                         const std::string& body,
                         std::uint32_t sessionId) {
    auto& previous = lastKey[path][sessionId];
    std::string key = restRecordKey(path, body);
    if (previous == key) return;
    previous = std::move(key);

    if (!announced) {
      announced = true;
      std::cout << "REST API found; recording its responses too.\n";
    }
    std::lock_guard<std::mutex> guard(gRestMutex);
    gRestQueue.push_back({
        path,
        body,
        nowMicros() - startedAt,
        sessionId});
  };
  /**
   * How long to wait before probing again once nothing is serving the API.
   *
   * This used to stop asking for good, which lost every REST record whenever
   * the recorder was started first -- which is the documented workflow: start
   * it, see "Waiting for LMU shared memory...", then launch the sim. LMU's
   * REST server is not listening at that point, so the very first probe is
   * refused, and the tape came out with pit estimates, the refuel target,
   * energy, wear and weather all missing, announced by one line that is easy
   * to miss.
   *
   * Doubling to a ceiling: quick to catch an API that is merely not up yet,
   * while an installation that has none settles at one probe a minute.
   */
  int absentRetryMs = 2000;
  const int maxAbsentRetryMs = 60000;

  while (!gStopRequested) {
    bool refused = false;
    for (const char* path : kRestPaths) {
      if (gStopRequested) break;
      // The session a request belongs to is the one live when it starts. A
      // response that lands after a session switch is dropped rather than
      // labelled with the new session; the next poll records it there.
      const std::uint32_t sessionAtRequest =
          gRecorderSession.load(std::memory_order_relaxed);
      std::string body;
      int status = 0;
      const HttpResult result = irdashies::lmu_replay::httpGet(
          host, port, path, timeoutMs, body, &status);

      if (result == HttpResult::Refused) {
        // Nothing is serving the API yet. Said once, then retried on a
        // lengthening interval rather than given up on.
        if (!reportedAbsent) {
          reportedAbsent = true;
          std::cout << "No REST API on " << host << ":" << port
                    << " yet; retrying while recording shared memory.\n";
        }
        refused = true;
        break;
      }
      const bool sessionChanged =
          gRecorderSession.load(std::memory_order_relaxed) !=
          sessionAtRequest;
      if (result == HttpResult::Ok) {
        if (!sessionChanged) record(path, body, sessionAtRequest);
      } else if (
          result == HttpResult::Status &&
          std::strcmp(path, kGameStatePath) == 0) {
        if (!sessionChanged) {
          record(path, restFailureBody("status", status, body), sessionAtRequest);
        }
      }
    }
    if (gStopRequested) break;
    if (refused) {
      // An API that answered and has gone is the sim closing, and the app
      // stops trusting GetGameState's last answer when that happens; so does
      // a replay, given the refusal. Not before it ever answered: a refusal
      // first thing is the app's cue that there is no API at all.
      if (announced) {
        record(
            kGameStatePath,
            restFailureBody("refused", 0, ""),
            gRecorderSession.load(std::memory_order_relaxed));
      }
      // Slept in slices so a stop request is still acted on promptly.
      for (int waited = 0; waited < absentRetryMs && !gStopRequested;
           waited += 100) {
        Sleep(100);
      }
      absentRetryMs = (std::min)(absentRetryMs * 2, maxAbsentRetryMs);
      continue;
    }
    Sleep(static_cast<DWORD>(intervalMs));
  }

  irdashies::lmu_replay::httpShutdown();
}

/**
 * Copies the mapping, retrying while the writer is mid-update.
 *
 * The same lock-free scheme the production addon uses: the update counters are
 * read either side of the copy, and a copy they disagree across was torn.
 */
bool captureSnapshot(const LMUObjectOut* mapped, LMUObjectOut& out) {
  for (int attempt = 0; attempt < 4; ++attempt) {
    const std::uint32_t beforeScoring =
        mapped->generic.events.SME_UPDATE_SCORING;
    const std::uint32_t beforeTelemetry =
        mapped->generic.events.SME_UPDATE_TELEMETRY;
    MemoryBarrier();
    std::memcpy(&out, mapped, sizeof(LMUObjectOut));
    MemoryBarrier();
    if (beforeScoring == mapped->generic.events.SME_UPDATE_SCORING &&
        beforeTelemetry == mapped->generic.events.SME_UPDATE_TELEMETRY &&
        beforeScoring == out.generic.events.SME_UPDATE_SCORING &&
        beforeTelemetry == out.generic.events.SME_UPDATE_TELEMETRY) {
      return true;
    }
  }
  return false;
}

int runRecord(const Options& options) {
  SetConsoleCtrlHandler(consoleHandler, TRUE);

  TapeWriter writer;
  std::string error;
  if (!writer.open(options.path, error)) {
    std::cerr << error << "\n";
    return 1;
  }

  std::cout << "Waiting for LMU shared memory...\n";

  HANDLE mapping = NULL;
  const std::uint8_t* view = nullptr;
  const std::uint64_t startedAt = nowMicros();
  bool wasMapped = false;
  LMUObjectOut snapshot{};
  std::uint64_t frames = 0;
  // Matches the grace the app's bridge allows before it calls a disconnect, so
  // a tape and a live session agree about when the sim has gone.
  const std::uint64_t kStaleLimitMicros = 3'000'000;
  std::uint32_t lastTick = 0;
  std::uint64_t lastTickAt = 0;

  // On its own thread: see restCaptureLoop. Disabled with --no-rest, which is
  // the way to record a tape deliberately without them.
  std::thread restThread;
  if (options.restIntervalMillis > 0) {
    restThread = std::thread(
        restCaptureLoop,
        options.restHost,
        options.restPort,
        static_cast<int>(options.restIntervalMillis),
        // A loopback reply that takes this long means trouble, and the thread
        // must not sit on a dead socket while a session is being recorded.
        500,
        startedAt);
  }

  std::uint64_t restRecords = 0;
  LmuSessionTracker sessionTracker;

  while (!gStopRequested) {
    if (options.durationSeconds > 0.0) {
      const double elapsed =
          static_cast<double>(nowMicros() - startedAt) / 1'000'000.0;
      if (elapsed >= options.durationSeconds) break;
    }

    if (mapping == NULL) {
      mapping = OpenFileMappingW(FILE_MAP_READ, FALSE, kMappingName);
      if (mapping != NULL) {
        view = static_cast<const std::uint8_t*>(
            MapViewOfFile(mapping, FILE_MAP_READ, 0, 0, sizeof(LMUObjectOut)));
        if (view == nullptr) {
          CloseHandle(mapping);
          mapping = NULL;
        } else {
          std::cout << "Mapped. Recording; Ctrl+C to stop.\n";
          wasMapped = true;
        }
      }
    }

    if (view != nullptr) {
      const auto* mapped = reinterpret_cast<const LMUObjectOut*>(view);
      if (captureSnapshot(mapped, snapshot)) {
        // The mapping outlives the sim: this process holds its own handle, so
        // after LMU exits the view stays readable and the last frame sits
        // there forever. Reading on alone, the recorder appended zero-deltas
        // for as long as it was left running and never wrote a Disconnect --
        // and on replay those frames look like a live, perfectly still car.
        //
        // The publisher's own counter is what distinguishes the two. It stops
        // advancing when nothing is writing.
        const std::uint32_t tick = snapshot.generic.events.SME_UPDATE_TELEMETRY;
        const std::uint64_t now = nowMicros();
        if (tick != lastTick) {
          lastTick = tick;
          lastTickAt = now;
        }
        if (lastTickAt != 0 && now - lastTickAt > kStaleLimitMicros) {
          if (!writer.appendDisconnect(now - startedAt, error)) {
            std::cerr << error << "\n";
            break;
          }
          UnmapViewOfFile(view);
          view = nullptr;
          CloseHandle(mapping);
          mapping = NULL;
          wasMapped = false;
          lastTickAt = 0;
          std::cout << "LMU stopped publishing; waiting again.\n";
          continue;
        }

        const std::uint32_t sessionId =
            sessionTracker.observe(snapshot.scoring.scoringInfo);
        gRecorderSession.store(sessionId, std::memory_order_relaxed);
        if (!writer.appendSnapshot(
                snapshot, nowMicros() - startedAt, error)) {
          std::cerr << error << "\n";
          break;
        }
        if (++frames % 500 == 0) {
          std::cout << "  " << frames << " frames\r" << std::flush;
        }
      }
    } else if (wasMapped) {
      if (!writer.appendDisconnect(nowMicros() - startedAt, error)) {
        std::cerr << error << "\n";
        break;
      }
      wasMapped = false;
      std::cout << "LMU went away; waiting again.\n";
    }

    // Drained here so only this thread writes to the tape. A REST record
    // between snapshots is exactly where the player expects to find one.
    {
      std::vector<PendingRest> pending;
      {
        std::lock_guard<std::mutex> guard(gRestMutex);
        pending.swap(gRestQueue);
      }
      for (const auto& entry : pending) {
        if (!writer.appendRest(
                entry.path,
                entry.body,
                entry.elapsedMicros,
                error,
                entry.sessionId)) {
          std::cerr << error << "\n";
          gStopRequested = true;
          break;
        }
        ++restRecords;
      }
    }

    Sleep(options.pollMillis);
  }

  // The loop also exits on --duration and on a write failure, neither of which
  // sets this. Without it the capture thread keeps polling and the join below
  // never returns, so the tape is never finished and the file stays empty.
  gStopRequested = true;
  if (restThread.joinable()) restThread.join();

  // Whatever the thread queued after the last drain.
  {
    std::vector<PendingRest> pending;
    {
      std::lock_guard<std::mutex> guard(gRestMutex);
      pending.swap(gRestQueue);
    }
    for (const auto& entry : pending) {
      if (writer.appendRest(
              entry.path,
              entry.body,
              entry.elapsedMicros,
              error,
              entry.sessionId)) {
        ++restRecords;
      }
    }
  }

  if (view != nullptr) UnmapViewOfFile(view);
  if (mapping != NULL) CloseHandle(mapping);

  if (!writer.finish(error)) {
    std::cerr << error << "\n";
    return 1;
  }
  std::cout << "\nWrote " << writer.recordCount() << " records to "
            << options.path << "\n";
  if (options.restIntervalMillis > 0) {
    std::cout << "  including " << restRecords << " REST records\n";
  }
  return 0;
}

/**
 * The longest name the sim's 32-byte fields hold, leaving room for the NUL.
 *
 * Replacements are truncated to it, because that is what the app would read
 * anyway -- truncating here means the tape never claims a name longer than it
 * can store.
 */
constexpr std::size_t kNameFieldLimit = 31;

std::string trim(const std::string& text) {
  const auto first = text.find_first_not_of(" \t");
  if (first == std::string::npos) return std::string();
  return text.substr(first, text.find_last_not_of(" \t") - first + 1);
}

/**
 * Reads a fixed-size char field as a string, stopping at the first NUL.
 *
 * The sim pads these buffers, so the size is the bound and the NUL only says
 * where the name ends inside it.
 */
std::string boundedString(const char* field, std::size_t size) {
  const std::size_t length =
      static_cast<std::size_t>(std::find(field, field + size, '\0') - field);
  return std::string(field, length);
}

/** Overwrites a fixed-size char field, NUL-padded and never overrunning. */
void writeBounded(char* field, std::size_t size, const std::string& value) {
  if (size == 0) return;
  std::memset(field, 0, size);
  std::memcpy(field, value.data(), std::min(value.size(), size - 1));
}

/** Every occurrence, not just the first: a name can appear more than once. */
std::string replaceAll(
    std::string text,
    const std::string& from,
    const std::string& to) {
  if (from.empty()) return text;
  std::size_t at = 0;
  while ((at = text.find(from, at)) != std::string::npos) {
    text.replace(at, from.size(), to);
    at += to.size();
  }
  return text;
}

/**
 * Decodes one UTF-8 sequence, returning the code point and its length.
 *
 * Needed because a JSON writer may escape a non-ASCII character as \uXXXX,
 * which is per code point rather than per byte -- so finding the escaped form
 * of a name means knowing what its bytes decode to. A malformed sequence is
 * reported as a single byte, so a name the sim wrote in some other encoding
 * degrades to not matching rather than to a crash.
 */
std::uint32_t decodeUtf8(
    const std::string& text,
    std::size_t at,
    std::size_t& length) {
  const auto byte = static_cast<unsigned char>(text[at]);
  const auto continuation = [&](std::size_t offset) {
    return at + offset < text.size() &&
           (static_cast<unsigned char>(text[at + offset]) & 0xC0) == 0x80;
  };
  const auto tail = [&](std::size_t offset) {
    return static_cast<std::uint32_t>(
        static_cast<unsigned char>(text[at + offset]) & 0x3F);
  };

  if (byte < 0x80) {
    length = 1;
    return byte;
  }
  if ((byte & 0xE0) == 0xC0 && continuation(1)) {
    length = 2;
    return ((byte & 0x1Fu) << 6) | tail(1);
  }
  if ((byte & 0xF0) == 0xE0 && continuation(1) && continuation(2)) {
    length = 3;
    return ((byte & 0x0Fu) << 12) | (tail(1) << 6) | tail(2);
  }
  if ((byte & 0xF8) == 0xF0 && continuation(1) && continuation(2) &&
      continuation(3)) {
    length = 4;
    return ((byte & 0x07u) << 18) | (tail(1) << 12) | (tail(2) << 6) | tail(3);
  }
  length = 1;
  return byte;
}

/** Appends one \uXXXX escape, in the hex case asked for. */
void appendUnicodeEscape(
    std::string& out,
    std::uint32_t code,
    bool upperHex) {
  const char* digits = upperHex ? "0123456789ABCDEF" : "0123456789abcdef";
  out += "\\u";
  for (int shift = 12; shift >= 0; shift -= 4) {
    out += digits[(code >> shift) & 0xF];
  }
}

/**
 * The name as it would appear inside a JSON string.
 *
 * `escapeNonAscii` picks between the two forms a writer may have produced:
 * the characters as literal UTF-8, which is what the app's own fixtures carry,
 * or every non-ASCII code point as \uXXXX, which is what a stricter writer
 * emits. Both are searched for, because the tape holds whatever LMU sent and
 * a name that only matched one form would be left in the file.
 *
 * The structural characters are escaped either way, since a literal quote or
 * backslash cannot appear in a JSON string at all.
 */
std::string jsonEncoded(
    const std::string& text,
    bool escapeNonAscii,
    bool upperHex) {
  std::string out;
  out.reserve(text.size() + 8);
  for (std::size_t i = 0; i < text.size();) {
    std::size_t length = 1;
    const std::uint32_t code = decodeUtf8(text, i, length);
    if (code == '"') {
      out += "\\\"";
    } else if (code == '\\') {
      out += "\\\\";
    } else if (code == '\b') {
      out += "\\b";
    } else if (code == '\f') {
      out += "\\f";
    } else if (code == '\n') {
      out += "\\n";
    } else if (code == '\r') {
      out += "\\r";
    } else if (code == '\t') {
      out += "\\t";
    } else if (code < 0x20) {
      appendUnicodeEscape(out, code, upperHex);
    } else if (code < 0x80 || !escapeNonAscii) {
      out.append(text, i, length);
    } else if (code <= 0xFFFF) {
      appendUnicodeEscape(out, code, upperHex);
    } else {
      // Outside the basic plane JSON uses a surrogate pair, the same way a
      // UTF-16 string would.
      const std::uint32_t offset = code - 0x10000;
      appendUnicodeEscape(out, 0xD800 + (offset >> 10), upperHex);
      appendUnicodeEscape(out, 0xDC00 + (offset & 0x3FF), upperHex);
    }
    i += length;
  }
  return out;
}

/** Splits on runs of spaces, dropping empties. */
std::vector<std::string> words(const std::string& text) {
  std::vector<std::string> out;
  std::istringstream stream(text);
  std::string word;
  while (stream >> word) out.push_back(word);
  return out;
}

/**
 * The initial-and-surname spelling, or empty when the name has no surname.
 *
 * LMU's pit menu names the driver this way -- "H Attard" where the scoring
 * block holds the full name -- so the full name being replaced everywhere else
 * still left this one behind, 999 times in a four-minute capture. It is a
 * different string rather than a different encoding, which is why no amount of
 * escape handling reaches it.
 *
 * The initial is taken as a whole UTF-8 sequence, so an accented first name
 * abbreviates to a character rather than to half of one.
 */
std::string initialAndSurname(const std::string& name, bool withDot) {
  auto parts = words(name);
  // A pool name that ran out repeats with a number appended, so a trailing
  // number is a disambiguator rather than a surname. Abbreviating without
  // noticing turned "Keep Unused 2" into "K 2".
  std::string suffix;
  if (parts.size() >= 2 &&
      parts.back().find_first_not_of("0123456789") == std::string::npos) {
    suffix = " " + parts.back();
    parts.pop_back();
  }
  if (parts.size() < 2) return {};
  std::size_t length = 1;
  decodeUtf8(parts.front(), 0, length);
  return parts.front().substr(0, length) + (withDot ? ". " : " ") +
         parts.back() + suffix;
}

/** One spelling of one name, and what takes its place. */
struct NameSubstitution {
  /** The text to find, as it would appear in a JSON body. */
  std::string from;
  /** The replacement, encoded so the body stays valid JSON. */
  std::string to;
  /** The name this came from, for reporting a leftover. */
  std::string original;
};

/**
 * Every spelling of every name, longest first.
 *
 * Longest first across all names rather than per name, so a spelling that
 * contains another -- a full name against its own abbreviation, or one
 * driver's surname inside another's -- is replaced whole rather than having
 * its tail rewritten by the shorter one.
 *
 * `extras` are the literals given with --also-scrub, for a spelling this does
 * not predict. They are substitutions in their own right, so an already
 * anonymised tape can be cleaned without the original name being present to
 * derive anything from.
 */
std::vector<NameSubstitution> buildNameSubstitutions(
    const std::vector<std::string>& originals,
    const std::map<std::string, std::string>& assigned,
    const std::vector<std::pair<std::string, std::string>>& extras) {
  std::vector<NameSubstitution> subs;
  const auto add = [&subs](
                       const std::string& from,
                       const std::string& to,
                       const std::string& original) {
    if (from.empty() || from == to) return;
    for (const auto& existing : subs) {
      if (existing.from == from) return;
    }
    subs.push_back({from, to, original});
  };

  const auto addEveryEncoding = [&add](
                                    const std::string& from,
                                    const std::string& to,
                                    const std::string& original) {
    // The replacement stays literal UTF-8: valid JSON whichever encoding the
    // match used, so one form of it covers every candidate.
    const std::string encoded = jsonEncoded(to, false, false);
    add(from, encoded, original);
    add(jsonEncoded(from, false, false), encoded, original);
    add(jsonEncoded(from, true, false), encoded, original);
    add(jsonEncoded(from, true, true), encoded, original);
  };

  // Before the derived forms, because `add` keeps the first substitution for a
  // given string and an instruction given on the command line has to beat one
  // this worked out for itself. A derived form claimed "F Alonso" first and
  // the replacement asked for was silently dropped.
  for (const auto& extra : extras) {
    addEveryEncoding(extra.first, extra.second, extra.first);
  }

  for (const auto& original : originals) {
    const auto found = assigned.find(original);
    if (found == assigned.end()) continue;
    const std::string& pseudonym = found->second;

    addEveryEncoding(original, pseudonym, original);
    // Abbreviated the same way it was found, so the pit menu still reads like
    // a pit menu rather than suddenly carrying a full name.
    for (const bool withDot : {false, true}) {
      const std::string shortOriginal = initialAndSurname(original, withDot);
      const std::string shortPseudonym = initialAndSurname(pseudonym, withDot);
      if (shortOriginal.empty()) continue;
      addEveryEncoding(
          shortOriginal,
          shortPseudonym.empty() ? pseudonym : shortPseudonym,
          original);
    }
  }

  std::sort(
      subs.begin(),
      subs.end(),
      [](const NameSubstitution& a, const NameSubstitution& b) {
        return a.from.size() > b.from.size();
      });
  return subs;
}

/** Replaces every spelling of every name in a JSON body. */
std::string rewriteNamesInJson(
    const std::string& body,
    const std::vector<NameSubstitution>& subs) {
  std::string out = body;
  for (const auto& sub : subs) {
    out = replaceAll(out, sub.from, sub.to);
  }
  return out;
}

/** A name and enough of its surroundings to show what carried it. */
std::string contextAround(
    const std::string& text,
    std::size_t at,
    std::size_t length) {
  const std::size_t from = at > 30 ? at - 30 : 0;
  const std::size_t to = std::min(text.size(), at + length + 30);
  return text.substr(from, to - from);
}

/**
 * Loads the replacement names.
 *
 * One name per line. A line may be a complete name ("Lewis Hamilton") or a
 * first and last name separated by a comma or a tab, which are joined with a
 * space -- so a list exported from a spreadsheet works unedited. Blank lines
 * and lines starting with '#' are ignored, so the file can be commented.
 */
bool loadNamePool(
    const std::string& path,
    std::vector<std::string>& pool,
    std::string& error) {
  std::ifstream stream(path);
  if (!stream) {
    error = "Failed to open names file: " + path;
    return false;
  }

  std::string line;
  while (std::getline(stream, line)) {
    if (!line.empty() && line.back() == '\r') line.pop_back();
    const auto separator = line.find_first_of(",\t");
    if (separator != std::string::npos) {
      line = trim(line.substr(0, separator)) + " " +
             trim(line.substr(separator + 1));
    }
    line = trim(line);
    if (line.empty() || line.front() == '#') continue;
    if (line.size() > kNameFieldLimit) line.resize(kNameFieldLimit);
    line = trim(line);
    if (!line.empty()) pool.push_back(line);
  }

  if (pool.empty()) {
    error = "No usable names in " + path;
    return false;
  }
  return true;
}

/**
 * Hands out one pseudonym per real name, the same one every time.
 *
 * Keyed on the original name rather than on a vehicle id, which is what keeps
 * the result coherent: mPlayerName and the player's own mDriverName carry the
 * same string, so they get the same pseudonym without this having to know
 * which slot the player is in. A car that leaves and rejoins on another id
 * keeps its name for the same reason.
 *
 * Assignment is by order of first appearance, so one tape and one names file
 * always produce the same output.
 */
/**
 * The tape path the baked driver ratings are stored under.
 *
 * Not a real endpoint: LMU serves nothing here and the app never fetches it.
 * It is a reserved slot in the tape's REST records, which are just
 * (path, body) pairs, so ratings ride along in the existing structure rather
 * than needing a record kind and a format bump of their own.
 *
 * Must match REPLAY_RATINGS_PATH in src/app/lmu/raceos/tapeRatings.ts;
 * rest/recorderParity.spec.ts fails when they disagree.
 */
constexpr const char* kReplayRatingsPath = "/irdashies/replay/driver-ratings";

/** Synthetic Steam ids start here, so an anonymised one is obvious on sight. */
constexpr std::uint64_t kFakeSteamIdBase = 76561190000000000ULL;

/**
 * Real Steam ids to synthetic ones, stable within a tape.
 *
 * A Steam id is a permanent, publicly resolvable account handle, so leaving it
 * beside a pseudonymised name defeats the pseudonym entirely -- which is what
 * anonymise is for.
 *
 * Mapped rather than zeroed although nothing now reads it: the sim publishes 0
 * for every driver on the builds seen so far, so a tape carrying real ids came
 * from a build that does fill them, and that is the tape where replacing them
 * matters. Zeroing would also erase the evidence that the field was ever
 * populated, which is the one thing a future reader would want from it.
 *
 * Assignment is by order of first appearance, like NamePool, so one tape
 * always anonymises to the same output.
 */
class SteamIdPool {
 public:
  const std::string& fakeFor(const std::string& original) {
    const auto existing = assigned_.find(original);
    if (existing != assigned_.end()) return existing->second;
    const std::uint64_t fake = kFakeSteamIdBase + ++taken_;
    return assigned_.emplace(original, std::to_string(fake)).first->second;
  }

  const std::map<std::string, std::string>& assigned() const {
    return assigned_;
  }

 private:
  std::map<std::string, std::string> assigned_;
  std::uint64_t taken_ = 0;
};

/**
 * The end of the JSON value starting at `at`, which must be a '{'.
 *
 * String-aware, so a brace inside a string value does not close the object
 * early. Returns std::string::npos when the text runs out first.
 *
 * Enough JSON to find one object inside a file this program otherwise only
 * ever rewrites as text. A parser would be the wrong trade for it: the one
 * shape read here is written by the app itself, a few lines away in
 * storage/driverRatings.ts.
 */
std::size_t jsonObjectEnd(const std::string& text, std::size_t at) {
  if (at >= text.size() || text[at] != '{') return std::string::npos;
  int depth = 0;
  bool inString = false;
  bool escaped = false;
  for (std::size_t i = at; i < text.size(); ++i) {
    const char c = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (c == '\\') {
        escaped = true;
      } else if (c == '"') {
        inString = false;
      }
      continue;
    }
    if (c == '"') {
      inString = true;
    } else if (c == '{') {
      ++depth;
    } else if (c == '}') {
      if (--depth == 0) return i + 1;
    }
  }
  return std::string::npos;
}

/**
 * Builds the ratings body for the tape, keyed by driver name.
 *
 * Reads the app's cache file, which stores entries as
 * `{"version":2,"entries":{"<driverName>":{"rating":{...},"at":<ms>}}}`, and
 * keeps the rating objects verbatim under the names they were stored against.
 * An entry with no "rating" key is a remembered miss -- a driver the service
 * had nothing for -- and is skipped, so it stays a miss on replay rather than
 * becoming a driver with an empty badge.
 *
 * The keys are written as the real names and left for the caller to put
 * through rewriteNamesInJson, exactly like every other recorded body. That is
 * what makes an anonymised tape's ratings line up: the keys become the same
 * pseudonyms the snapshots carry, with no second mapping to keep in step.
 *
 * Returns an empty string when there is nothing worth writing, which the
 * caller treats as "no record", not as a failure.
 */
std::string buildRatingsBody(
    const std::string& cacheText,
    const std::vector<std::string>& driverNames) {
  std::string body;
  for (const auto& driverName : driverNames) {
    const std::string key = "\"" + driverName + "\"";
    const auto keyAt = cacheText.find(key);
    if (keyAt == std::string::npos) continue;
    const auto entryAt = cacheText.find('{', keyAt + key.size());
    if (entryAt == std::string::npos) continue;
    const auto entryEnd = jsonObjectEnd(cacheText, entryAt);
    if (entryEnd == std::string::npos) continue;
    const std::string entry =
        cacheText.substr(entryAt, entryEnd - entryAt);

    const auto ratingAt = entry.find("\"rating\":");
    if (ratingAt == std::string::npos) continue;
    const auto objectAt = entry.find('{', ratingAt);
    if (objectAt == std::string::npos) continue;
    const auto objectEnd = jsonObjectEnd(entry, objectAt);
    if (objectEnd == std::string::npos) continue;

    if (!body.empty()) body += ",";
    body += key + ":" + entry.substr(objectAt, objectEnd - objectAt);
  }
  return body.empty() ? std::string() : "{" + body + "}";
}

class NamePool {
 public:
  explicit NamePool(std::vector<std::string> names) : names_(std::move(names)) {}

  const std::string& pseudonymFor(const std::string& original) {
    const auto existing = assigned_.find(original);
    if (existing != assigned_.end()) return existing->second;

    // Past the end of the pool names repeat with a number appended rather
    // than collide: two drivers sharing a name in the standings reads as a
    // fault in the app rather than as a short list here.
    const std::size_t round = taken_ / names_.size();
    std::string name = names_[taken_ % names_.size()];
    if (round > 0) {
      const std::string suffix = " " + std::to_string(round + 1);
      if (name.size() + suffix.size() > kNameFieldLimit) {
        name.resize(kNameFieldLimit - suffix.size());
      }
      name += suffix;
    }
    ++taken_;
    return assigned_.emplace(original, std::move(name)).first->second;
  }

  const std::map<std::string, std::string>& assigned() const {
    return assigned_;
  }

 private:
  std::vector<std::string> names_;
  std::map<std::string, std::string> assigned_;
  std::size_t taken_ = 0;
};

/**
 * The contact reports in LMU's results text, without the names.
 *
 * Rebuilt from the numbers in each line rather than edited, so nothing else in
 * it, a name the grid does not list included, can reach the tape.
 */
std::string contactsWithoutNames(const std::string& results) {
  static const std::regex contact(
      R"re(^<Incident et="([\d.]+)">.*\((\d+)\) reported contact \(([\d.]+)\) )re"
      R"re(with (?:another vehicle .*\((\d+)\)|(Immovable|Sign|Wheel|Wing)))re");
  // Far longer than any report, and short enough for std::regex to be safe on.
  constexpr std::size_t kMaxLine = 512;
  std::string kept;
  std::istringstream lines(results);
  std::string line;
  std::smatch match;
  while (std::getline(lines, line)) {
    if (line.size() > kMaxLine || !std::regex_search(line, match, contact))
      continue;
    kept += "<Incident et=\"" + match[1].str() + "\">Driver(" +
            match[2].str() + ") reported contact (" + match[3].str() +
            ") with " +
            (match[4].matched ? "another vehicle Driver(" + match[4].str() + ")"
                              : match[5].str()) +
            "</Incident>\n";
  }
  return kept;
}

/**
 * Every field in a snapshot that names a person, and what becomes of it.
 *
 * mPlrFileName is zeroed rather than renamed. It is the player's own
 * "<name>.PLR" on rF2-derived sims and nothing in the app reads it, so a tape
 * would otherwise carry a real name that no consumer could even be seen using.
 *
 * The scoring stream carries result lines with names in them. Only its contact
 * reports are read, so those are written out afresh and the rest is zeroed.
 *
 * mServerName is replaced rather than zeroed, so an anonymised tape can be
 * told apart from one recorded offline.
 */
void anonymiseSnapshot(
    LMUObjectOut& snapshot,
    NamePool& pool,
    SteamIdPool& steamPool,
    const std::map<std::string, std::string>& serverRewrites) {
  for (std::size_t i = 0; i < LMU_MAX_VEHICLES; ++i) {
    auto& vehicle = snapshot.scoring.vehScoringInfo[i];
    // Done for every occupied slot, including one whose name is empty: an id
    // without a name still identifies the person outright.
    if (vehicle.mSteamID != 0) {
      vehicle.mSteamID = std::strtoull(
          steamPool.fakeFor(std::to_string(vehicle.mSteamID)).c_str(),
          nullptr,
          10);
    }
    const std::string original =
        boundedString(vehicle.mDriverName, sizeof(vehicle.mDriverName));
    // An empty slot is not a person. Naming it would invent a driver the tape
    // never had, in a slot the mapper reads by occupancy.
    if (original.empty()) continue;
    writeBounded(
        vehicle.mDriverName,
        sizeof(vehicle.mDriverName),
        pool.pseudonymFor(original));
  }

  auto& info = snapshot.scoring.scoringInfo;
  const std::string player =
      boundedString(info.mPlayerName, sizeof(info.mPlayerName));
  if (!player.empty()) {
    writeBounded(
        info.mPlayerName, sizeof(info.mPlayerName), pool.pseudonymFor(player));
  }
  std::memset(info.mPlrFileName, 0, sizeof(info.mPlrFileName));
  // Distinct servers stay distinct, because a different server is one of the
  // boundaries the session tracker reads. A shared "SERVER" would collapse
  // two sessions into one and make their REST records unreachable.
  const std::string originalServer =
      boundedString(info.mServerName, sizeof(info.mServerName));
  if (originalServer.empty()) {
    writeBounded(info.mServerName, sizeof(info.mServerName), "SERVER");
  } else {
    const auto rewrite = serverRewrites.find(originalServer);
    writeBounded(
        info.mServerName,
        sizeof(info.mServerName),
        rewrite == serverRewrites.end() ? "SERVER" : rewrite->second);
  }
  // The host's address, which identifies a server and the people on it just as
  // plainly as a name does. Nothing in the app reads either, and an offline
  // capture leaves them zero -- so they went unnoticed until an online one was
  // considered. Zeroed rather than replaced, because any value here would
  // claim to be an address.
  info.mServerPublicIP = 0;
  info.mServerPort = 0;
  // Five 260-byte filesystem paths -- userData, customVariables,
  // stewardResults, playerProfile, pluginsFolder -- which on Windows are
  // rooted under C:\Users\<name>, so the block carries the account name
  // outright. Nothing in the app reads any of it, which is exactly why it went
  // unnoticed: it is copied into every snapshot and encoded into every tape
  // without ever being looked at. Zeroed whole rather than field by field,
  // since none of it is wanted.
  std::memset(&snapshot.paths, 0, sizeof(snapshot.paths));
  auto* results = reinterpret_cast<char*>(snapshot.scoring.scoringStream);
  const std::size_t resultsSize = sizeof(snapshot.scoring.scoringStream);
  writeBounded(
      results,
      resultsSize,
      contactsWithoutNames(boundedString(results, resultsSize)));
  std::memset(
      snapshot.scoring.scoringStreamSize,
      0,
      sizeof(snapshot.scoring.scoringStreamSize));
}

/** Collects the server a snapshot carries, in order, without changing it. */
void collectServerName(const LMUObjectOut& snapshot, std::vector<std::string>& out) {
  const auto& info = snapshot.scoring.scoringInfo;
  const std::string server =
      boundedString(info.mServerName, sizeof(info.mServerName));
  if (server.empty()) return;
  if (std::find(out.begin(), out.end(), server) == out.end()) {
    out.push_back(server);
  }
}

/** Collects the names a snapshot carries, in order, without changing it. */
void collectNames(const LMUObjectOut& snapshot, std::vector<std::string>& out) {
  const auto remember = [&out](std::string name) {
    if (name.empty()) return;
    if (std::find(out.begin(), out.end(), name) == out.end()) {
      out.push_back(std::move(name));
    }
  };
  for (std::size_t i = 0; i < LMU_MAX_VEHICLES; ++i) {
    const auto& vehicle = snapshot.scoring.vehScoringInfo[i];
    remember(boundedString(vehicle.mDriverName, sizeof(vehicle.mDriverName)));
  }
  const auto& info = snapshot.scoring.scoringInfo;
  remember(boundedString(info.mPlayerName, sizeof(info.mPlayerName)));
}

/**
 * Every real Steam id in the tape, in order of first appearance.
 *
 * Collected in the same pre-pass as the names and for the same reason: the
 * ratings record is written before the snapshots, so the whole mapping has to
 * exist before a single record goes out.
 */
void collectSteamIds(
    const LMUObjectOut& snapshot,
    std::vector<std::string>& out) {
  for (std::size_t i = 0; i < LMU_MAX_VEHICLES; ++i) {
    const std::uint64_t id = snapshot.scoring.vehScoringInfo[i].mSteamID;
    // 0 is an AI entry, not a person; there is nothing to anonymise.
    if (id == 0) continue;
    const std::string text = std::to_string(id);
    if (std::find(out.begin(), out.end(), text) == out.end()) {
      out.push_back(text);
    }
  }
}

/**
 * Rewrites a tape with every driver name replaced.
 *
 * A tape cannot be edited in place: names live inside run-length encoded
 * payloads, every record carries a checksum over its payload, and a delta is
 * an XOR against the frame before it. So each frame is decoded, patched and
 * re-encoded, and the writer recomputes the checksums.
 *
 * Two passes, the first reading only, so every name in the tape is known
 * before anything is written. That is what lets the REST bodies -- stored
 * verbatim, and not ours to parse -- be checked against the complete set
 * rather than against whatever had been seen by the time each came round.
 */
int runAnonymise(const Options& options) {
  std::vector<std::string> names;
  std::string error;
  if (!loadNamePool(options.namesPath, names, error)) {
    std::cerr << error << "\n";
    return 1;
  }

  TapeReader reader;
  if (!reader.open(options.inputPath, error)) {
    std::cerr << error << "\n";
    return 1;
  }

  TapeRecordHeader record{};
  LMUObjectOut snapshot{};
  std::string restPath;
  std::string restBody;

  std::vector<std::string> originals;
  std::vector<std::string> realSteamIds;
  std::vector<std::string> serverNames;
  while (true) {
    const auto result =
        reader.readNext(record, snapshot, restPath, restBody, error);
    if (result == TapeReadResult::EndOfFile) break;
    if (result == TapeReadResult::Error) {
      std::cerr << error << "\n";
      return 1;
    }
    const auto kind = static_cast<RecordKind>(record.kind);
    if (kind == RecordKind::Keyframe || kind == RecordKind::Delta) {
      collectNames(snapshot, originals);
      collectSteamIds(snapshot, realSteamIds);
      collectServerName(snapshot, serverNames);
    }
  }

  if (!reader.rewind(error)) {
    std::cerr << error << "\n";
    return 1;
  }

  NamePool pool(std::move(names));
  // Assign every pseudonym before a single record is written. The REST bodies
  // need the whole mapping up front: one can be stored before the snapshot
  // that first carries the name in it, and the replacement there has to be the
  // same one the snapshots get. Walking `originals` in order keeps the
  // assignment identical to what the lazy path produced, so an anonymised tape
  // is still reproducible.
  for (const auto& original : originals) pool.pseudonymFor(original);
  // An --also-scrub with no replacement takes one from the pool, so a literal
  // is scrubbed on the same terms as a name read out of the tape.
  auto extras = options.alsoScrub;
  for (auto& extra : extras) {
    if (extra.second.empty()) extra.second = pool.pseudonymFor(extra.first);
  }
  const auto rewrites =
      buildNameSubstitutions(originals, pool.assigned(), extras);

  // Assigned before anything is written, for the same reason the names are:
  // the ratings record goes out ahead of the snapshots and has to agree with
  // the ids they will carry.
  SteamIdPool steamPool;
  for (const auto& realId : realSteamIds) steamPool.fakeFor(realId);

  // Servers are anonymised without collapsing one into another: a new server
  // is a session boundary, and REST records are selected by it.
  std::map<std::string, std::string> serverRewrites;
  for (const auto& server : serverNames) {
    if (serverRewrites.find(server) != serverRewrites.end()) continue;
    const std::string replacement =
        serverRewrites.empty()
            ? "SERVER"
            : "SERVER " + std::to_string(serverRewrites.size() + 1);
    serverRewrites.emplace(server, replacement);
  }

  TapeWriter writer;
  if (!writer.open(options.outputPath, error)) {
    std::cerr << error << "\n";
    return 1;
  }

  // Driver ratings, baked in so a replay still shows the badges it was
  // recorded with. A replay cannot look anything up for itself: the ticket
  // that would authorise it is deliberately never recorded.
  bool ratingsBaked = false;
  if (options.bakeRatings) {
    std::string cachePath = options.ratingsPath;
    if (cachePath.empty()) {
      // Where Electron puts userData on Windows, which is the only platform
      // LMU runs on. Absent is ordinary, not an error.
      const char* appData = std::getenv("APPDATA");
      if (appData) {
        cachePath = std::string(appData) + "\\irdashies\\lmu-driver-ratings.json";
      }
    }
    std::string cacheText;
    if (!cachePath.empty()) {
      std::ifstream cacheFile(cachePath, std::ios::binary);
      if (cacheFile) {
        cacheText.assign(
            std::istreambuf_iterator<char>(cacheFile),
            std::istreambuf_iterator<char>());
      }
    }
    if (cacheText.empty()) {
      std::cout << "No driver rating cache at "
                << (cachePath.empty() ? "(unknown path)" : cachePath)
                << "; the replay will show no badges.\n";
    } else {
      // Through the same substitutions as every other body, so a name that
      // found its way into a badge string is scrubbed with the rest.
      const std::string body = rewriteNamesInJson(
          buildRatingsBody(cacheText, originals), rewrites);
      if (body.empty()) {
        std::cout << "No cached ratings matched this tape's drivers; the "
                     "replay will show no badges.\n";
      } else if (!writer.appendRest(kReplayRatingsPath, body, 0, error)) {
        std::cerr << error << "\n";
        return 1;
      } else {
        ratingsBaked = true;
      }
    }
  }

  std::uint64_t snapshots = 0;
  std::uint64_t disconnects = 0;
  std::uint64_t restRecords = 0;
  std::uint64_t restRewritten = 0;
  std::uint64_t restLeaks = 0;
  std::set<std::string> leakingPaths;
  std::map<std::string, std::string> leakExamples;
  while (true) {
    const auto result =
        reader.readNext(record, snapshot, restPath, restBody, error);
    if (result == TapeReadResult::EndOfFile) break;
    if (result == TapeReadResult::Error) {
      std::cerr << error << "\n";
      return 1;
    }

    bool ok = true;
    switch (static_cast<RecordKind>(record.kind)) {
      case RecordKind::Keyframe:
      case RecordKind::Delta:
        anonymiseSnapshot(snapshot, pool, steamPool, serverRewrites);
        ok = writer.appendSnapshot(snapshot, record.elapsedMicros, error);
        ++snapshots;
        break;
      case RecordKind::Disconnect:
        ok = writer.appendDisconnect(record.elapsedMicros, error);
        ++disconnects;
        break;
      case RecordKind::Rest: {
        // The garage screens carry names as ordinary content -- a setup named
        // after the player, the pit menu's driver-swap list -- so copying a
        // body through verbatim left the name in the tape.
        //
        // Rewritten as text rather than parsed: substituting a name needs no
        // knowledge of the shape, which is what made parsing look necessary in
        // the first place. Every JSON spelling of the name is tried, so an
        // escaped one is not missed.
        const std::string rewritten = rewriteNamesInJson(restBody, rewrites);
        if (rewritten != restBody) ++restRewritten;
        // Anything still present survived all of them: a name in an encoding
        // not covered here, or one the sim spells differently in JSON than in
        // the scoring block. Reported with its surroundings, so it is a
        // decision rather than a mystery.
        for (const auto& rewrite : rewrites) {
          if (rewrite.from.size() < 3) continue;
          const auto at = rewritten.find(rewrite.from);
          if (at == std::string::npos) continue;
          ++restLeaks;
          leakingPaths.insert(restPath);
          if (leakExamples.find(rewrite.from) == leakExamples.end()) {
            leakExamples.emplace(
                rewrite.from,
                contextAround(rewritten, at, rewrite.from.size()));
          }
          break;
        }
        ok = writer.appendRest(
            restPath,
            rewritten,
            record.elapsedMicros,
            error,
            record.flags);
        ++restRecords;
        break;
      }
      default:
        break;
    }
    if (!ok) {
      std::cerr << error << "\n";
      return 1;
    }
  }

  if (!writer.finish(error)) {
    std::cerr << error << "\n";
    return 1;
  }

  std::cout << "Anonymised:      " << options.inputPath << "\n"
            << "Wrote:           " << options.outputPath << "\n"
            << "Snapshots:       " << snapshots << "\n"
            << "Disconnects:     " << disconnects << "\n"
            << "REST records:    " << restRecords << " (" << restRewritten
            << " rewritten)\n"
            << "Names replaced:  " << pool.assigned().size() << "\n"
            << "Steam ids:       " << steamPool.assigned().size()
            << (ratingsBaked ? " (ratings baked in)" : " (no ratings)")
            << "\n";
  for (const auto& entry : pool.assigned()) {
    std::cout << "  " << entry.first << " -> " << entry.second << "\n";
  }
  if (restLeaks > 0) {
    std::cout << "WARNING:         " << restLeaks
              << " REST record(s) still carry an original name:\n";
    for (const auto& path : leakingPaths) {
      std::cout << "  " << path << "\n";
    }
    // The surrounding text is the whole point of reporting it: it says which
    // field carried the name, which is what deciding the next move needs.
    for (const auto& example : leakExamples) {
      std::cout << "  " << example.first << " in: ..." << example.second
                << "...\n";
    }
  }
  return 0;
}

int runInspect(const Options& options) {
  TapeReader reader;
  std::string error;
  if (!reader.open(options.path, error)) {
    std::cerr << error << "\n";
    return 1;
  }

  const auto& header = reader.fileHeader();
  std::cout << "Tape:            " << options.path << "\n"
            << "Format version:  " << header.formatVersion << "\n"
            << "Snapshot size:   " << header.snapshotSize << " bytes\n"
            << "Keyframe every:  " << header.keyframeInterval << " frames\n"
            << "Records:         " << header.recordCount << "\n"
            << "Duration:        "
            << static_cast<double>(header.durationMicros) / 1'000'000.0
            << " s\n";

  std::uint64_t keyframes = 0;
  std::uint64_t deltas = 0;
  std::uint64_t disconnects = 0;
  std::uint64_t restRecords = 0;
  std::uint64_t restBytes = 0;
  std::set<std::string> restPaths;
  std::uint64_t payloadBytes = 0;
  TapeRecordHeader record{};
  LMUObjectOut snapshot{};
  std::string restPath;
  std::string restBody;
  while (true) {
    const auto result =
        reader.readNext(record, snapshot, restPath, restBody, error);
    if (result == TapeReadResult::EndOfFile) break;
    if (result == TapeReadResult::Error) {
      std::cerr << error << "\n";
      return 1;
    }
    payloadBytes += record.payloadSize;
    switch (static_cast<RecordKind>(record.kind)) {
      case RecordKind::Keyframe: ++keyframes; break;
      case RecordKind::Delta: ++deltas; break;
      case RecordKind::Disconnect: ++disconnects; break;
      case RecordKind::Rest:
        ++restRecords;
        restBytes += record.payloadSize;
        restPaths.insert(restPath);
        break;
      default: break;
    }
  }

  const std::uint64_t snapshots = keyframes + deltas;
  std::cout << "Keyframes:       " << keyframes << "\n"
            << "Deltas:          " << deltas << "\n"
            << "Disconnects:     " << disconnects << "\n"
            << "REST records:    " << restRecords << " (" << restBytes
            << " bytes, " << restPaths.size() << " paths)\n"
            << "Payload bytes:   " << payloadBytes << "\n";
  for (const auto& path : restPaths) {
    std::cout << "  REST path:     " << path << "\n";
  }
  if (snapshots > 0) {
    const double raw =
        static_cast<double>(snapshots) * static_cast<double>(sizeof(LMUObjectOut));
    std::cout << "Compression:     "
              << (raw / static_cast<double>(payloadBytes ? payloadBytes : 1))
              << "x against raw snapshots\n";
  }
  return 0;
}

/**
 * Writes a synthetic tape.
 *
 * The format and the player can then be exercised without a copy of LMU, the
 * same role irsdk:fixture plays for the iRacing tool.
 */
int runFixture(const Options& options) {
  TapeWriter writer;
  std::string error;
  if (!writer.open(options.path, error)) {
    std::cerr << error << "\n";
    return 1;
  }

  LMUObjectOut snapshot{};
  snapshot.generic.gameVersion = 1902;
  snapshot.scoring.scoringInfo.mNumVehicles = 2;
  snapshot.telemetry.activeVehicles = 2;
  // Without these the addon reports no player car, and a tape with no player
  // exercises almost nothing: fuel, gear, inputs and the whole player half of
  // the frame are skipped.
  snapshot.telemetry.playerHasVehicle = 1;
  snapshot.telemetry.playerVehicleIdx = 0;
  snapshot.scoring.scoringInfo.mLapDist = 7004.0;
  std::strncpy(
      snapshot.scoring.scoringInfo.mTrackName,
      "Synthetic Circuit",
      sizeof(snapshot.scoring.scoringInfo.mTrackName) - 1);
  // Names, so a fixture exercises the fields anonymise rewrites. The player's
  // own scoring entry carries the same string as mPlayerName, which is what
  // the real sim does and what anonymise relies on to keep the two in step.
  std::strncpy(
      snapshot.scoring.scoringInfo.mPlayerName,
      "Synthetic Player",
      sizeof(snapshot.scoring.scoringInfo.mPlayerName) - 1);
  std::strncpy(
      snapshot.scoring.scoringInfo.mPlrFileName,
      "Synthetic Player.PLR",
      sizeof(snapshot.scoring.scoringInfo.mPlrFileName) - 1);
  // A non-zero address, so a spec can prove anonymise clears it. An offline
  // capture leaves these zero, which is why they went unnoticed.
  snapshot.scoring.scoringInfo.mServerPublicIP = 0x0A000001;
  snapshot.scoring.scoringInfo.mServerPort = 54297;
  std::strncpy(
      snapshot.scoring.scoringInfo.mServerName,
      "Synthetic Server",
      sizeof(snapshot.scoring.scoringInfo.mServerName) - 1);

  for (std::uint32_t frame = 0; frame < options.frames; ++frame) {
    const double seconds = static_cast<double>(frame) / 100.0;
    // As the sim writes it: a list of the events being reported, each by its
    // number, with 16 in every unused word. The last frame ends the session.
    std::array<std::uint32_t, sizeof(LMUEvent) / sizeof(std::uint32_t)> events;
    static_assert(sizeof(events) == sizeof(LMUEvent), "one word per event");
    events.fill(static_cast<std::uint32_t>(events.size()));
    std::size_t reported = 0;
    events[reported++] =
        offsetof(LMUEvent, SME_UPDATE_TELEMETRY) / sizeof(std::uint32_t);
    if (frame % 20 == 0)
      events[reported++] =
          offsetof(LMUEvent, SME_UPDATE_SCORING) / sizeof(std::uint32_t);
    if (frame + 1 == options.frames)
      events[reported++] =
          offsetof(LMUEvent, SME_END_SESSION) / sizeof(std::uint32_t);
    std::memcpy(&snapshot.generic.events, events.data(), sizeof(events));
    snapshot.scoring.scoringInfo.mCurrentET = seconds;
    // The results text one scoring update adds, held until the next replaces it.
    if (frame % 20 == 0) {
      auto& results = snapshot.scoring.scoringStream;
      std::memset(results, 0, sizeof(results));
      if (frame % 100 == 0) {
        std::snprintf(
            reinterpret_cast<char*>(results),
            sizeof(results),
            "<Incident et=\"%.1f\">Synthetic Player(0) reported contact "
            "(1750.25) with another vehicle S\xc3\xa9" "bastien Rival(1)"
            "</Incident>\n",
            seconds);
      }
    }
    for (int car = 0; car < 2; ++car) {
      auto& scoring = snapshot.scoring.vehScoringInfo[car];
      scoring.mID = car;
      scoring.mIsPlayer = car == 0 ? 1 : 0;
      scoring.mPlace = static_cast<std::uint8_t>(car + 1);
      // The rival's name is deliberately not pure ASCII -- "Sebastien" with
      // an accented e, written as explicit UTF-8 bytes so the source encoding
      // cannot change what is recorded. Real grids are full of such names, and
      // they are the ones a JSON writer may escape as é, which is what
      // anonymise has to match.
      std::strncpy(
          scoring.mDriverName,
          // The literal is split because "bastien" would otherwise be read as
          // a continuation of the hex escape.
          car == 0 ? "Synthetic Player" : "S\xc3\xa9" "bastien Rival",
          sizeof(scoring.mDriverName) - 1);
      // Steam ids, so a fixture exercises the id mapping and the baked
      // ratings as well as the names. Plausible Steam64 values rather than
      // small integers: the app filters ids that cannot be real.
      scoring.mSteamID =
          car == 0 ? 76561198000000111ULL : 76561198000000222ULL;
      scoring.mLapDist = std::fmod(seconds * 60.0 + car * 100.0, 7004.0);
      scoring.mTotalLaps = static_cast<std::int32_t>(seconds / 90.0);
      auto& telemetry = snapshot.telemetry.telemInfo[car];
      telemetry.mID = car;
      telemetry.mElapsedTime = seconds;
      telemetry.mLapNumber = scoring.mTotalLaps;
      telemetry.mFuel = 40.0 - seconds * 0.01;
      telemetry.mFuelCapacity = 110.0;
      telemetry.mGear = 4;
      telemetry.mEngineRPM = 7000.0 + std::sin(seconds) * 1500.0;
      telemetry.mUnfilteredThrottle = 0.8;
      telemetry.mUnfilteredBrake = 0.0;
      // |mLocalVel| is the speed the lap-distance reconstruction integrates.
      telemetry.mLocalVel.z = -60.0;
    }

    if (!writer.appendSnapshot(
            snapshot, static_cast<std::uint64_t>(seconds * 1'000'000.0),
            error)) {
      std::cerr << error << "\n";
      return 1;
    }

    // Synthetic REST responses, so a fixture exercises the whole tape format
    // and not only its snapshots. Written on the first frame and then about
    // once a second, which is roughly how often a real body changes once the
    // poller's backoff has settled.
    if (frame == 0 || frame % 100 == 99) {
      const auto elapsed = static_cast<std::uint64_t>(seconds * 1'000'000.0);
      std::ostringstream pit;
      pit << "{\"total\":" << (32.0 + std::sin(seconds))
          << ",\"damage\":" << (12.0 + std::cos(seconds)) << "}";
      if (!writer.appendRest(
              "/rest/strategy/pitstop-estimate", pit.str(), elapsed, error)) {
        std::cerr << error << "\n";
        return 1;
      }

      std::ostringstream refuel;
      refuel << "{\"fuelInfo\":{\"maxVirtualEnergy\":100},"
             << "\"wearables\":{\"body\":{\"aero\":0.1},"
             << "\"brakes\":[1,1,1,1],\"suspension\":[1,1,1,1]},"
             << "\"pitMenu\":{\"pitMenu\":["
             // The driver-swap entry, spelled the way LMU spells it: an
             // initial and a surname, where the scoring block holds the full
             // name. A real four-minute capture carried this 999 times and the
             // full-name replacement never touched it.
             << "{\"name\":\"DRIVER:\",\"currentSetting\":0,"
             << "\"settings\":[{\"text\":\"S Rival\"}]},"
             << "{\"name\":\"FUEL:\","
             << "\"currentSetting\":0,\"settings\":[{\"text\":\"+"
             << (30.0 + static_cast<double>(frame) * 0.01) << " L\"}]}]}}";
      if (!writer.appendRest(
              "/rest/garage/UIScreen/RepairAndRefuel", refuel.str(), elapsed,
              error)) {
        std::cerr << error << "\n";
        return 1;
      }

      // The garage screen, which is where names turn up in a real capture: a
      // setup named after the player, and the driver-swap list. One name is
      // literal and one is \u-escaped, which are the two spellings a JSON
      // writer may use and both of which anonymise has to find.
      const std::string setup =
          "{\"SETUP_OVERVIEW\":{\"VM_FUEL_LEVEL\":"
          "{\"stringValue\":\"0.83\",\"maxValue\":110},"
          "\"setupName\":\"Synthetic Player trim\"},"
          "\"driverSwap\":[\"Synthetic Player\",\"S\\u00e9bastien Rival\"]}";
      if (!writer.appendRest(
              "/rest/garage/UIScreen/CarSetupOverview", setup, elapsed,
              error)) {
        std::cerr << error << "\n";
        return 1;
      }
    }
  }

  if (!writer.finish(error)) {
    std::cerr << error << "\n";
    return 1;
  }
  std::cout << "Wrote " << writer.recordCount() << " records to "
            << options.path << "\n";
  return 0;
}

}  // namespace

int main(int argc, char** argv) {
  Options options;
  std::string error;
  if (!parseOptions(argc, argv, options, error)) {
    std::cerr << error << "\n";
    return 2;
  }

  if (options.command == "record") return runRecord(options);
  if (options.command == "inspect") return runInspect(options);
  if (options.command == "fixture") return runFixture(options);
  if (options.command == "anonymise") return runAnonymise(options);

  std::cerr << "Unknown command: " << options.command << "\n";
  return 2;
}
