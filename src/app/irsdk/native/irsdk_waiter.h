#pragma once

#include <array>
#include <chrono>
#include <memory>
#include <mutex>
#include <process.h>
#include <string>
#include <node_api.h>
#include <windows.h>
#include <tlhelp32.h>

#include "lib/irsdk_capture.h"

std::size_t irsdk_readableViewSize(const char* base);

namespace irdashies { namespace irsdk {

// Separate handles from the synchronous SDK. Probes can stop or reopen their
// own mapping without invalidating the wait or a frame being read by JS.
class FrameWaiter {
  using Clock = std::chrono::steady_clock;
  using Session = std::shared_ptr<const std::string>;
  static constexpr auto publisherCheckInterval = std::chrono::seconds(1);
  struct Frame {
    irsdk_capture capture;
    Session session;
    bool due = false;
  };

 public:
  struct Stats {
    uint64_t captured = 0, skipped = 0, overflow = 0, sampledOut = 0;
  };

  ~FrameWaiter() { stop(); }

  bool start(napi_env env, napi_value callback, int hz) {
    stopEvent = CreateEvent(nullptr, TRUE, FALSE, nullptr);
    if (!stopEvent) return false;
    napi_value name;
    if (napi_create_string_utf8(env, "iRacing frames", NAPI_AUTO_LENGTH, &name) != napi_ok ||
        napi_create_threadsafe_function(env, callback, nullptr, name, 1, 1,
            nullptr, nullptr, nullptr, nullptr, &wake) != napi_ok) return false;
    napi_unref_threadsafe_function(env, wake);
    rate = hz;
    thread = reinterpret_cast<HANDLE>(_beginthreadex(nullptr, 0, [](void* self) -> unsigned {
      static_cast<FrameWaiter*>(self)->run();
      return 0;
    }, this, 0, nullptr));
    return thread != nullptr;
  }

  void stop() {
    if (thread) {
      SetEvent(stopEvent);
      WaitForSingleObject(thread, INFINITE);
      CloseHandle(thread);
      thread = nullptr;
    }
    if (wake) napi_release_threadsafe_function(wake, napi_tsfn_abort);
    wake = nullptr;
    if (stopEvent) CloseHandle(stopEvent);
    stopEvent = nullptr;
  }

  void setRate(int hz) { rate = hz; }
  bool connected() const { return running; }
  const char* sessionText() const { return current ? current->c_str() : ""; }

  Stats takeStats() {
    std::lock_guard<std::mutex> lock(mutex);
    auto sample = stats;
    stats = {};
    return sample;
  }

  // JS owns the returned capture until the next read. No N-API or mapping
  // access under the queue lock. A disconnect survives a delayed JS wake.
  int read(irsdk_capture& capture) {
    std::lock_guard<std::mutex> lock(mutex);
    while (size && !disconnected) {
      auto& frame = queue[head];
      pop();
      if (!frame.capture.valid) {
        disconnected = true;
        break;
      }
      if (!frame.due) continue;
      std::swap(capture, frame.capture);
      current.swap(frame.session);
      return 1;
    }
    if (disconnected) {
      disconnected = false;
      current.reset();
      capture.valid = false;
      return -1;
    }
    return 0;
  }

 private:
  HANDLE thread = nullptr, stopEvent = nullptr;
  napi_threadsafe_function wake = nullptr;
  std::atomic<int> rate{25};
  std::atomic<bool> running{false};
  std::mutex mutex;
  Stats stats;
  std::array<Frame, 16> queue;
  size_t head = 0, size = 0;
  bool disconnected = false;
  Session current;

  void pop() {
    head = (head + 1) % queue.size();
    --size;
  }

  void push(Frame& spare, int64_t missed) {
    std::lock_guard<std::mutex> lock(mutex);
    if (spare.capture.valid) {
      ++stats.captured;
      stats.skipped += missed;
      if (!spare.due) ++stats.sampledOut;
    }
    if (size == queue.size()) {
      // Even a full ring must preserve a disconnect before the next session.
      if (!queue[head].capture.valid) disconnected = true;
      else if (queue[head].due) ++stats.overflow;
      pop();
    }
    std::swap(queue[(head + size) % queue.size()], spare);
    ++size;
  }

  void notify() {
    // A single outstanding callback drains all pending frames.
    if (wake && napi_call_threadsafe_function(wake, nullptr, napi_tsfn_nonblocking) == napi_closing) {
      wake = nullptr;
      SetEvent(stopEvent);
    }
  }

  static bool publisherPresent() {
    // The same replay executable can publish to either mapping. Never retain
    // the marker across checks, so a crashed publisher releases it on exit.
#if defined(IRDASHIES_IRSDK_REPLAY_NAMES)
    constexpr auto marker = IRDASHIES_IRSDK_ISOLATED_REPLAY_OWNER;
#else
    constexpr auto marker = IRDASHIES_IRSDK_PRODUCTION_REPLAY_OWNER;
#endif
    if (HANDLE owner = OpenEventW(SYNCHRONIZE, FALSE, marker)) {
      CloseHandle(owner);
      return true;
    }
    if (GetLastError() != ERROR_FILE_NOT_FOUND) return true;
#if defined(IRDASHIES_IRSDK_REPLAY_NAMES)
    return false;
#else
    DWORD sessionId;
    if (!ProcessIdToSessionId(GetCurrentProcessId(), &sessionId)) return true;
    const HANDLE processes = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (processes == INVALID_HANDLE_VALUE) return true;

    PROCESSENTRY32W process{};
    process.dwSize = sizeof(process);
    BOOL found = Process32FirstW(processes, &process);
    while (found) {
      if (_wcsicmp(process.szExeFile, L"iRacingSim64DX11.exe") == 0) {
        DWORD publisherSession;
        if (!ProcessIdToSessionId(process.th32ProcessID, &publisherSession) ||
            publisherSession == sessionId) break;
      }
      found = Process32NextW(processes, &process);
    }
    // Only infer an exit after successfully checking the process list.
    const bool present = found || GetLastError() != ERROR_NO_MORE_FILES;
    CloseHandle(processes);
    return present;
#endif
  }

  void run() {
    // Only used if the SDK signal stays set. Ordinary updates wait solely
    // on the SDK event and the interruptible shutdown event.
    HANDLE timer = CreateWaitableTimerEx(nullptr, nullptr,
        CREATE_WAITABLE_TIMER_HIGH_RESOLUTION, TIMER_ALL_ACCESS);
    bool firstAttempt = true;
    while (WaitForSingleObject(stopEvent, 0) == WAIT_TIMEOUT) {
      HANDLE mapping = OpenFileMapping(FILE_MAP_READ, FALSE, IRSDK_MEMMAPFILENAME);
      const char* data = mapping ? static_cast<const char*>(
          MapViewOfFile(mapping, FILE_MAP_READ, 0, 0, 0)) : nullptr;
      // Another reader may still have the old mapping open after an exit.
      const bool hasPublisher = data && publisherPresent();
      HANDLE event = hasPublisher ? OpenEvent(SYNCHRONIZE, FALSE, IRSDK_DATAVALIDEVENTNAME) : nullptr;
      if (hasPublisher) listen(data, irsdk_readableViewSize(data), event, timer);
      if (event) CloseHandle(event);
      if (data) UnmapViewOfFile(data);
      if (mapping) CloseHandle(mapping);
      // The startup probe may have reported a live sim that exited before
      // our first capture. Reconcile it once, then only notify on transitions.
      if (running.exchange(false) || firstAttempt) {
        Frame boundary;
        push(boundary, 0);
        notify();
      }
      firstAttempt = false;
      if (WaitForSingleObject(stopEvent, hasPublisher ? 100 : 1000) != WAIT_TIMEOUT) break;
    }
    if (timer) CloseHandle(timer);
  }

  bool waitForUpdate(HANDLE event, HANDLE timer, Clock::time_point started, bool idle) {
    // A missing signal must not exhaust the SDK's triple buffer. Back off
    // to 100 ms when the source itself is idle, without waking JS.
    HANDLE events[] = {stopEvent, event};
    const DWORD result = WaitForMultipleObjects(event ? 2 : 1, events, FALSE, idle ? 100 : 24);
    if (result == WAIT_OBJECT_0 || result == WAIT_FAILED) return false;
    const auto gap = started + std::chrono::milliseconds(4) - Clock::now();
    if (gap > Clock::duration::zero()) {
      LARGE_INTEGER delay{};
      delay.QuadPart = -1 - std::chrono::duration_cast<std::chrono::nanoseconds>(gap).count() / 100;
      HANDLE waits[] = {stopEvent, timer};
      if (timer && SetWaitableTimer(timer, &delay, 0, nullptr, nullptr, FALSE)) {
        if (WaitForMultipleObjects(2, waits, FALSE, INFINITE) != WAIT_OBJECT_0 + 1) return false;
      } else if (WaitForSingleObject(stopEvent, 4) != WAIT_TIMEOUT) return false;
    }
    return true;
  }

  void listen(const char* data, size_t bytes, HANDLE event, HANDLE timer) {
    const auto copy = [&](size_t offset, void* dest, size_t length) {
      if (!byteRange(offset, length, bytes)) return false;
      std::memcpy(dest, data + offset, length);
      return true;
    };
    Frame spare;
    Session session;
    int lastTick = INT_MAX, previousRate = 0;
    int64_t nextDue = 0;
    auto lastFrame = Clock::now();
    auto nextPublisherCheck = lastFrame + publisherCheckInterval;
    // The mapping may be present just before the first connected tick.
    // Wait on the event once before releasing an inactive view for retry.
    if (bytes < sizeof(irsdk_header)) return;
    irsdk_header initial{};
    std::memcpy(&initial, data, sizeof(initial));
    if (!(initial.status & irsdk_stConnected) &&
        !waitForUpdate(event, timer, lastFrame, true)) return;
    while (true) {
      const auto started = Clock::now();
      // Signals can coalesce. Recover up to one SDK ring per wake.
      for (int i = 0; i < IRSDK_MAX_BUFS; ++i) {
        const int previous = lastTick;
        const auto prior = spare.capture.header;
        if (!captureFrame(copy, bytes, lastTick, &spare.capture, true)) {
          if (lastTick == INT_MAX) return;
          if (lastTick < previous) {
            lastTick = INT_MAX;
            previousRate = 0;
            session.reset();
            continue;
          }
          break;
        }
        if (lastTick == INT_MAX) break; // SDK sentinel, never enqueue in a loop.
        auto& captured = spare.capture.header;
        const bool reset = previous == INT_MAX || !sameLayout(prior, captured);
        if (reset || !session || captured.sessionInfoUpdate != prior.sessionInfoUpdate ||
            captured.sessionInfoLen != prior.sessionInfoLen) {
          session = copySession(copy, bytes, captured);
        }
        const auto header = captured;
        spare.session = session;
        // Integer source-clock deadlines avoid wall-clock jitter and drift.
        // 25 Hz on 60 Hz lands on ticks 0, 3, 5, 8, 10, 12, ...
        const int hz = rate.load();
        const int64_t now = static_cast<int64_t>(lastTick) * hz;
        if (reset || hz != previousRate) nextDue = now;
        previousRate = hz;
        const bool due = now >= nextDue;
        if (due) nextDue += ((now - nextDue) / header.tickRate + 1) * header.tickRate;
        spare.due = due;
        running = true;
        push(spare, reset ? 0 : static_cast<int64_t>(lastTick) - previous - 1);
        // The swapped-in storage may belong to a much older layout.
        spare.capture.header = header;
        lastFrame = started;
        if (due) notify();
      }
      // The mapping can outlive a publisher that exits without clearing its
      // connected flag. A paused publisher can also stop advancing ticks.
      if (started - lastFrame >= publisherCheckInterval && started >= nextPublisherCheck) {
        if (!publisherPresent()) return;
        nextPublisherCheck = started + publisherCheckInterval;
      }
      if (!waitForUpdate(event, timer, started,
              started - lastFrame >= std::chrono::milliseconds(100))) return;
    }
  }
};

}} // namespace irdashies::irsdk
