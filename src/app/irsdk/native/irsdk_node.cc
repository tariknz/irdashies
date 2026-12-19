#include "./irsdk_node.h"
#include "./lib/yaml_parser.h"
#ifdef IRDASHIES_TAPE_CONTROLS
#include "./replay/irsdk_tape.h"
#endif

/*
Nan::SetPrototypeMethod(tmpl, "getSessionData", GetSessionData);
Nan::SetPrototypeMethod(tmpl, "getSessionVersionNum", GetSessionVersionNum);
Nan::SetPrototypeMethod(tmpl, "getTelemetryData", GetTelemetryData);
Nan::SetPrototypeMethod(tmpl, "broadcast", BroadcastMessage);
Nan::SetPrototypeMethod(tmpl, "__getTelemetryTypes", __GetTelemetryTypes);
*/

// ---------------------------
// Constructors
// ---------------------------
Napi::Object iRacingSdkNode::Init(Napi::Env env, Napi::Object exports)
{
  Napi::Function func = DefineClass(env, "iRacingSdkNode", {
    // Properties
    // Runtime-pointer overloads, not the templated forms which ICE on MSVC/VS 2026.
    InstanceAccessor("currDataVersion", &iRacingSdkNode::GetCurrSessionDataVersion, nullptr),
    InstanceAccessor("enableLogging", &iRacingSdkNode::GetEnableLogging, &iRacingSdkNode::SetEnableLogging),
    // Methods
    //Control
    InstanceMethod("startSDK", &iRacingSdkNode::StartSdk),
    InstanceMethod("stopSDK", &iRacingSdkNode::StopSdk),
    InstanceMethod("waitForData", &iRacingSdkNode::WaitForData),
#ifndef IRDASHIES_TAPE_CONTROLS
    InstanceMethod("startFrameWaiter", &iRacingSdkNode::StartFrameWaiter),
    InstanceMethod("setFrameRate", &iRacingSdkNode::SetFrameRate),
    InstanceMethod("readFrame", &iRacingSdkNode::ReadFrame),
    InstanceMethod("takeFrameStats", &iRacingSdkNode::TakeFrameStats),
#endif
    InstanceMethod("broadcast", &iRacingSdkNode::BroadcastMessage),
#ifdef IRDASHIES_TAPE_CONTROLS
    InstanceMethod("getTapeReplayStatus", &iRacingSdkNode::GetTapeReplayStatus),
    InstanceMethod("seekTapeReplay", &iRacingSdkNode::SeekTapeReplay),
    InstanceMethod("setTapeReplaySpeed", &iRacingSdkNode::SetTapeReplaySpeed),
    InstanceMethod("setTapeReplayPaused", &iRacingSdkNode::SetTapeReplayPaused),
#endif
    // Getters
    InstanceMethod("isRunning", &iRacingSdkNode::IsRunning),
    InstanceMethod("getSessionVersionNum", &iRacingSdkNode::GetSessionVersionNum),
    InstanceMethod("getSessionData", &iRacingSdkNode::GetSessionData),
    InstanceMethod("getTelemetryData", &iRacingSdkNode::GetTelemetryData),
    InstanceMethod("getTelemetryDataView", &iRacingSdkNode::GetTelemetryDataView),
    InstanceMethod("getTelemetryVariable", &iRacingSdkNode::GetTelemetryVar),
    // Helpers
    InstanceMethod("__getTelemetryTypes", &iRacingSdkNode::__GetTelemetryTypes)
  });

  Napi::FunctionReference* constructor = new Napi::FunctionReference();
  *constructor = Napi::Persistent(func);
  env.SetInstanceData(constructor);

  exports.Set("iRacingSdkNode", func);
  return exports;
}

iRacingSdkNode::iRacingSdkNode(const Napi::CallbackInfo &info)
  : Napi::ObjectWrap<iRacingSdkNode>(info)
  , _loggingEnabled(false)
  , _sessionStatusID(0)
  , _lastSessionCt(-1)
  , _sessionData(NULL)
{
  printf("Initializing cpp class instance...\n");
}

// ---------------------------
// Property implementations
// ---------------------------
Napi::Value iRacingSdkNode::GetCurrSessionDataVersion(const Napi::CallbackInfo &info)
{
  int ver = this->_lastSessionCt;
  return Napi::Number::New(info.Env(), ver);
}

Napi::Value iRacingSdkNode::GetEnableLogging(const Napi::CallbackInfo &info)
{
  bool enabled = this->_loggingEnabled;
  return Napi::Boolean::New(info.Env(), enabled);
}

void iRacingSdkNode::SetEnableLogging(const Napi::CallbackInfo &info, const Napi::Value &value)
{
  Napi::Boolean enable;
  if (info.Length() <= 0 || !info[0].IsBoolean()) {
    enable = Napi::Boolean::New(info.Env(), false);
  } else {
    enable = info[0].As<Napi::Boolean>();
  }
  printf("Setting logging enabled: %i\n", enable.Value());
  this->_loggingEnabled = enable;
}

// ---------------------------
// Instance implementations
// ---------------------------
// SDK Control
Napi::Value iRacingSdkNode::StartSdk(const Napi::CallbackInfo &info)
{
#ifndef IRDASHIES_TAPE_CONTROLS
  if (_waiter) return Napi::Boolean::New(info.Env(), _waiter->connected());
#endif
  printf("Starting SDK...\n");
  if (!irsdk_isConnected()) {
    bool result = irsdk_startup();
    printf("Connected at least! %i\n", result);
    return Napi::Boolean::New(info.Env(), result);
  }
  return Napi::Boolean::New(info.Env(), true);
}

Napi::Value iRacingSdkNode::StopSdk(const Napi::CallbackInfo &info)
{
#ifndef IRDASHIES_TAPE_CONTROLS
  if (_waiter) {
    napi_remove_env_cleanup_hook(info.Env(), CleanupWaiter, this);
    _waiter.reset();
    Unref();
  }
#endif
  irsdk_shutdown();
  this->_capture = {};
  this->ResetTelemetryCache();
  this->_lastSessionCt = -1;
  this->_sessionData = nullptr;
  return Napi::Boolean::New(info.Env(), true);
}

Napi::Value iRacingSdkNode::WaitForData(const Napi::CallbackInfo &info)
{
#ifndef IRDASHIES_TAPE_CONTROLS
  if (_waiter) return Napi::Boolean::New(info.Env(), false);
#endif
  // Figure out the time to wait
  // This will default to the timeout set on the class
  Napi::Number timeout;
  if (info.Length() <= 0 || !info[0].IsNumber()) {
    timeout = Napi::Number::New(info.Env(), 16);
  } else {
    timeout = info[0].As<Napi::Number>();
  }

  const bool hadFrame = this->_capture.valid;
  const irsdk_header previous = this->_capture.header;
  if (!irsdk_isConnected() && !irsdk_startup()) {
    this->_capture.valid = false;
    this->ResetTelemetryCache();
    this->_lastSessionCt = -1;
    this->_sessionData = nullptr;
    return Napi::Boolean::New(info.Env(), false);
  }

  const bool dataReady = irsdk_waitForDataReady(timeout.Int32Value(), &this->_capture);
  if (dataReady) {
    if (!hadFrame || !irdashies::irsdk::sameLayout(previous, this->_capture.header)) {
      this->ResetTelemetryCache();
      this->_sessionStatusID++;
      this->_lastSessionCt = -1;
      this->_sessionData = nullptr;
    }
    return Napi::Boolean::New(info.Env(), true);
  }
  if (!irsdk_isConnected()) {
    this->_capture.valid = false;
    this->ResetTelemetryCache();
    this->_lastSessionCt = -1;
    this->_sessionData = nullptr;
  }
  return Napi::Boolean::New(info.Env(), false);
}

#ifndef IRDASHIES_TAPE_CONTROLS
static int frameRate(const Napi::CallbackInfo& info) {
  if (!info.Length() || !info[0].IsNumber()) return 0;
  const double hz = info[0].As<Napi::Number>().DoubleValue();
  return hz >= 25 && hz <= 60 ? static_cast<int>(hz) : 0;
}

void iRacingSdkNode::CleanupWaiter(void* instance) {
  static_cast<iRacingSdkNode*>(instance)->_waiter.reset();
}

Napi::Value iRacingSdkNode::StartFrameWaiter(const Napi::CallbackInfo& info) {
  const int hz = frameRate(info);
  if (_waiter || !hz || info.Length() != 2 || !info[1].IsFunction())
    return Napi::Boolean::New(info.Env(), false);

  // Release the startup probe's view. Only the waiter owns live handles now.
  irsdk_shutdown();
  _capture.valid = false;
  _sessionData = nullptr;
  _lastSessionCt = -1;
  auto waiter = std::make_unique<irdashies::irsdk::FrameWaiter>();
  if (!waiter->start(info.Env(), info[1], hz) ||
      napi_add_env_cleanup_hook(info.Env(), CleanupWaiter, this) != napi_ok)
    return Napi::Boolean::New(info.Env(), false);
  Ref(); // Keep the cleanup hook's target alive until stopSDK or env teardown.
  _waiter = std::move(waiter);
  return Napi::Boolean::New(info.Env(), true);
}

Napi::Value iRacingSdkNode::SetFrameRate(const Napi::CallbackInfo& info) {
  const int hz = frameRate(info);
  if (_waiter && hz) _waiter->setRate(hz);
  return info.Env().Undefined();
}

Napi::Value iRacingSdkNode::ReadFrame(const Napi::CallbackInfo& info) {
  const bool hadFrame = _capture.valid;
  const auto previous = _capture.header;
  const int result = _waiter ? _waiter->read(_capture) : 0;
  if (result == -1 || (result == 1 && (!hadFrame ||
      !irdashies::irsdk::sameLayout(previous, _capture.header)))) {
    ResetTelemetryCache();
    _lastSessionCt = -1;
    _sessionData = nullptr;
  }
  return Napi::Number::New(info.Env(), result);
}

Napi::Value iRacingSdkNode::TakeFrameStats(const Napi::CallbackInfo& info) {
  if (!_waiter) return info.Env().Undefined();
  const auto stats = _waiter->takeStats();
  auto result = Napi::Object::New(info.Env());
  result.Set("captured", static_cast<double>(stats.captured));
  result.Set("skipped", static_cast<double>(stats.skipped));
  result.Set("overflow", static_cast<double>(stats.overflow));
  result.Set("sampledOut", static_cast<double>(stats.sampledOut));
  return result;
}
#endif

#ifdef IRDASHIES_TAPE_CONTROLS
Napi::Value iRacingSdkNode::GetTapeReplayStatus(const Napi::CallbackInfo &info)
{
  const auto status = irsdk_tape_getStatus();
  auto result = Napi::Object::New(info.Env());
  result.Set("position", status.position);
  result.Set("duration", status.duration);
  result.Set("speed", status.speed);
  result.Set("paused", status.paused);
  result.Set("ended", status.ended);
  return result;
}

Napi::Value iRacingSdkNode::SeekTapeReplay(const Napi::CallbackInfo &info)
{
  const bool valid = info.Length() > 0 && info[0].IsNumber();
  return Napi::Boolean::New(info.Env(), valid &&
      irsdk_tape_seek(info[0].As<Napi::Number>().DoubleValue()));
}

Napi::Value iRacingSdkNode::SetTapeReplaySpeed(const Napi::CallbackInfo &info)
{
  const bool valid = info.Length() > 0 && info[0].IsNumber();
  return Napi::Boolean::New(info.Env(), valid &&
      irsdk_tape_setSpeed(info[0].As<Napi::Number>().DoubleValue()));
}

Napi::Value iRacingSdkNode::SetTapeReplayPaused(const Napi::CallbackInfo &info)
{
  const bool valid = info.Length() > 0 && info[0].IsBoolean();
  return Napi::Boolean::New(info.Env(), valid &&
      irsdk_tape_setPaused(info[0].As<Napi::Boolean>().Value()));
}
#endif

Napi::Value iRacingSdkNode::BroadcastMessage(const Napi::CallbackInfo &info)
{
  auto env = info.Env();

  // S2 hardening: validate all args up front. The previous guard
  // accepted info.Length() == 3 but then read info[3] out of bounds via
  // .As<Napi::Number>() on the absent slot, and never type-checked
  // info[1] or info[2]. The minimum required is msg + arg1 + arg2
  // (every switch case below uses at least three positions). arg3 is
  // read defensively below — only the two camera-switch variants need
  // it, and those reject when it's missing.
  if (info.Length() < 3 ||
      !info[0].IsNumber() ||
      !info[1].IsNumber() ||
      !info[2].IsNumber()) {
    return Napi::Boolean::New(env, false);
  }

  int msgEnumIndex = info[0].As<Napi::Number>().Int32Value();
  irsdk_BroadcastMsg msgType = static_cast<irsdk_BroadcastMsg>(msgEnumIndex);

  // Args
  int arg1 = info[1].As<Napi::Number>().Int32Value();
  auto arg2 = info[2].As<Napi::Number>();

  // arg3 is only required by the camera-switch variants. Read it
  // defensively so the other variants (which currently pass 3 args from
  // TS — see irsdk-node.ts) continue to work.
  bool hasArg3 = info.Length() > 3 && info[3].IsNumber();
  auto arg3 = hasArg3 ? info[3].As<Napi::Number>() : Napi::Number::New(env, -1);

  // these defs are in irsdk_defines.cpp
  switch (msgType)
  {
  // irsdk_BroadcastMsg msg, int arg1, int arg2, int var3
  case irsdk_BroadcastCamSwitchPos: // @todo we need to use irsdk_padCarNum for arg1
  case irsdk_BroadcastCamSwitchNum:
    if (!hasArg3) return Napi::Boolean::New(env, false);
    printf("BroadcastMessage(msgType: %d, arg1: %d, arg2: %d, arg3: %d)\n", msgType, arg1, arg2.Int32Value(), arg3.Int32Value());
    irsdk_broadcastMsg(msgType, arg1, arg2, arg3);
    break;

  // irsdk_BroadcastMsg msg, int arg1, int unused, int unused
  case irsdk_BroadcastReplaySearch: // arg1 == irsdk_RpySrchMode
  case irsdk_BroadcastReplaySetState: // arg1 == irsdk_RpyStateMode
  case irsdk_BroadcastCamSetState: // arg1 == irsdk_CameraState
  case irsdk_BroadcastTelemCommand: // arg1 == irsdk_TelemCommandMode
  case irsdk_BroadcastVideoCapture: // arg1 == irsdk_VideoCaptureMode
    printf("BroadcastMessage(msgType: %d, arg1: %d, arg2: -1, arg3: -1)\n", msgType, arg1);
    irsdk_broadcastMsg(msgType, arg1, -1, -1);
    break;

  // irsdk_BroadcastMsg msg, int arg1, int arg2, int unused
  case irsdk_BroadcastReloadTextures: // arg1 == irsdk_ReloadTexturesMode
  case irsdk_BroadcastChatComand: // arg1 == irsdk_ChatCommandMode
  case irsdk_BroadcastReplaySetPlaySpeed:
    printf("BroadcastMessage(msgType: %d, arg1: %d, arg2: %d, arg3: -1)\n", msgType, arg1, arg2.Int32Value());
    irsdk_broadcastMsg(msgType, arg1, arg2, -1);
    break;

  // irsdk_BroadcastMsg msg, int arg1, int arg2
  // These two must use the integer overload. The float overload scales its
  // argument by 65536 before packing, which corrupts a frame number or a
  // session-time-in-ms and makes the replay seek land at the session start.
  case irskd_BroadcastReplaySetPlayPosition: // arg2 == frame number
  case irsdk_BroadcastReplaySearchSessionTime: // arg2 == sessionTime in ms
    irsdk_broadcastMsg(msgType, arg1, arg2.Int32Value());
    break;

  // irsdk_BroadcastMsg msg, int arg1, float arg2
  case irsdk_BroadcastPitCommand: // arg1 == irsdk_PitCommandMode
  case irsdk_BroadcastFFBCommand: // arg1 == irsdk_FFBCommandMode
    printf("BroadcastMessage(msgType: %d, arg1: %d, arg2: %f)\n", msgType, arg1, (float)arg2.FloatValue());
    irsdk_broadcastMsg(msgType, arg1, (float)arg2.FloatValue());
    break;

  default:
    printf("Attempted to broadcast an unsupported message.");
    return Napi::Boolean::New(env, false);
  }

  return Napi::Boolean::New(env, true);
}

// SDK State Getters
Napi::Value iRacingSdkNode::IsRunning(const Napi::CallbackInfo &info)
{
#ifndef IRDASHIES_TAPE_CONTROLS
  if (_waiter) return Napi::Boolean::New(info.Env(), _waiter->connected());
#endif
  bool result = irsdk_isConnected();
  return Napi::Boolean::New(info.Env(), result);
}

Napi::Value iRacingSdkNode::GetSessionVersionNum(const Napi::CallbackInfo &info)
{
#ifndef IRDASHIES_TAPE_CONTROLS
  if (_waiter) return Napi::Number::New(info.Env(), _capture.valid ? _capture.header.sessionInfoUpdate : -1);
#endif
  int sessVer = irsdk_getSessionInfoStrUpdate();
  return Napi::Number::New(info.Env(), sessVer);
}

// Return the length of a valid non-ASCII UTF-8 sequence, or zero for legacy
// bytes. Bound every read and reject overlong encodings, surrogates and values
// beyond U+10FFFF before passing text to N-API.
static size_t Utf8SequenceLength(const char* input, size_t remaining) {
    const auto* bytes = reinterpret_cast<const unsigned char*>(input);
    const unsigned char first = bytes[0];
    const size_t length = first >= 0xC2 && first <= 0xDF ? 2
        : first >= 0xE0 && first <= 0xEF ? 3
        : first >= 0xF0 && first <= 0xF4 ? 4 : 0;
    if (length == 0 || remaining < length) return 0;

    for (size_t i = 1; i < length; ++i) {
        if (bytes[i] < 0x80 || bytes[i] > 0xBF) return 0;
    }
    if ((first == 0xE0 && bytes[1] < 0xA0) ||
        (first == 0xED && bytes[1] > 0x9F) ||
        (first == 0xF0 && bytes[1] < 0x90) ||
        (first == 0xF4 && bytes[1] > 0x8F)) return 0;
    return length;
}

// Preserve UTF-8 from current sessions, converting legacy Windows-1252 bytes.
std::string ConvertToUTF8(const char* input) {
    if (!input) return "";
    
    const size_t inputLength = strlen(input);
    const char* end = input + inputLength;
    std::string result;
    result.reserve(inputLength * 2); // Reserve space for potential UTF-8 expansion
    
    for (const char* p = input; *p; ++p) {
        unsigned char c = *p;
        if (c < 0x80) {
            // ASCII character
            result += c;
        } else {
            // Decode per sequence: a legacy byte elsewhere in the session must
            // not cause already-valid UTF-8 driver/team names to be re-encoded.
            const size_t utf8Length = Utf8SequenceLength(p, static_cast<size_t>(end - p));
            if (utf8Length != 0) {
                result.append(p, utf8Length);
                p += utf8Length - 1;
                continue;
            }
            // Windows-1252 to UTF-8 conversion
            switch (c) {
                case 0x80: result += "\xE2\x82\xAC"; break; // €
                case 0x82: result += "\xE2\x80\x9A"; break; // ‚
                case 0x83: result += "\xC6\x92"; break;     // ƒ
                case 0x84: result += "\xE2\x80\x9E"; break; // „
                case 0x85: result += "\xE2\x80\xA6"; break; // …
                case 0x86: result += "\xE2\x80\xA0"; break; // †
                case 0x87: result += "\xE2\x80\xA1"; break; // ‡
                case 0x88: result += "\xCB\x86"; break;     // ˆ
                case 0x89: result += "\xE2\x80\xB0"; break; // ‰
                case 0x8A: result += "\xC5\xA0"; break;     // Š
                case 0x8B: result += "\xE2\x80\xB9"; break; // ‹
                case 0x8C: result += "\xC5\x92"; break;     // Œ
                case 0x8E: result += "\xC5\xBD"; break;     // Ž
                case 0x91: result += "\xE2\x80\x98"; break; // '
                case 0x92: result += "\xE2\x80\x99"; break; // '
                case 0x93: result += "\xE2\x80\x9C"; break; // "
                case 0x94: result += "\xE2\x80\x9D"; break; // "
                case 0x95: result += "\xE2\x80\xA2"; break; // •
                case 0x96: result += "\xE2\x80\x93"; break; // –
                case 0x97: result += "\xE2\x80\x94"; break; // —
                case 0x98: result += "\xCB\x9C"; break;     // ˜
                case 0x99: result += "\xE2\x84\xA2"; break; // ™
                case 0x9A: result += "\xC5\xA1"; break;     // š
                case 0x9B: result += "\xE2\x80\xBA"; break; // ›
                case 0x9C: result += "\xC5\x93"; break;     // œ
                case 0x9E: result += "\xC5\xBE"; break;     // ž
                case 0x9F: result += "\xC5\xB8"; break;     // Ÿ
                case 0xA0: result += "\xC2\xA0"; break;     //  
                case 0xA1: result += "\xC2\xA1"; break;     // ¡
                case 0xA2: result += "\xC2\xA2"; break;     // ¢
                case 0xA3: result += "\xC2\xA3"; break;     // £
                case 0xA4: result += "\xC2\xA4"; break;     // ¤
                case 0xA5: result += "\xC2\xA5"; break;     // ¥
                case 0xA6: result += "\xC2\xA6"; break;     // ¦
                case 0xA7: result += "\xC2\xA7"; break;     // §
                case 0xA8: result += "\xC2\xA8"; break;     // ¨
                case 0xA9: result += "\xC2\xA9"; break;     // ©
                case 0xAA: result += "\xC2\xAA"; break;     // ª
                case 0xAB: result += "\xC2\xAB"; break;     // «
                case 0xAC: result += "\xC2\xAC"; break;     // ¬
                case 0xAD: result += "\xC2\xAD"; break;     // ­
                case 0xAE: result += "\xC2\xAE"; break;     // ®
                case 0xAF: result += "\xC2\xAF"; break;     // ¯
                case 0xB0: result += "\xC2\xB0"; break;     // °
                case 0xB1: result += "\xC2\xB1"; break;     // ±
                case 0xB2: result += "\xC2\xB2"; break;     // ²
                case 0xB3: result += "\xC2\xB3"; break;     // ³
                case 0xB4: result += "\xC2\xB4"; break;     // ´
                case 0xB5: result += "\xC2\xB5"; break;     // µ
                case 0xB6: result += "\xC2\xB6"; break;     // ¶
                case 0xB7: result += "\xC2\xB7"; break;     // ·
                case 0xB8: result += "\xC2\xB8"; break;     // ¸
                case 0xB9: result += "\xC2\xB9"; break;     // ¹
                case 0xBA: result += "\xC2\xBA"; break;     // º
                case 0xBB: result += "\xC2\xBB"; break;     // »
                case 0xBC: result += "\xC2\xBC"; break;     // ¼
                case 0xBD: result += "\xC2\xBD"; break;     // ½
                case 0xBE: result += "\xC2\xBE"; break;     // ¾
                case 0xBF: result += "\xC2\xBF"; break;     // ¿
                case 0xC0: result += "\xC3\x80"; break;     // À
                case 0xC1: result += "\xC3\x81"; break;     // Á
                case 0xC2: result += "\xC3\x82"; break;     // Â
                case 0xC3: result += "\xC3\x83"; break;     // Ã
                case 0xC4: result += "\xC3\x84"; break;     // Ä
                case 0xC5: result += "\xC3\x85"; break;     // Å
                case 0xC6: result += "\xC3\x86"; break;     // Æ
                case 0xC7: result += "\xC3\x87"; break;     // Ç
                case 0xC8: result += "\xC3\x88"; break;     // È
                case 0xC9: result += "\xC3\x89"; break;     // É
                case 0xCA: result += "\xC3\x8A"; break;     // Ê
                case 0xCB: result += "\xC3\x8B"; break;     // Ë
                case 0xCC: result += "\xC3\x8C"; break;     // Ì
                case 0xCD: result += "\xC3\x8D"; break;     // Í
                case 0xCE: result += "\xC3\x8E"; break;     // Î
                case 0xCF: result += "\xC3\x8F"; break;     // Ï
                case 0xD0: result += "\xC3\x90"; break;     // Ð
                case 0xD1: result += "\xC3\x91"; break;     // Ñ
                case 0xD2: result += "\xC3\x92"; break;     // Ò
                case 0xD3: result += "\xC3\x93"; break;     // Ó
                case 0xD4: result += "\xC3\x94"; break;     // Ô
                case 0xD5: result += "\xC3\x95"; break;     // Õ
                case 0xD6: result += "\xC3\x96"; break;     // Ö
                case 0xD7: result += "\xC3\x97"; break;     // ×
                case 0xD8: result += "\xC3\x98"; break;     // Ø
                case 0xD9: result += "\xC3\x99"; break;     // Ù
                case 0xDA: result += "\xC3\x9A"; break;     // Ú
                case 0xDB: result += "\xC3\x9B"; break;     // Û
                case 0xDC: result += "\xC3\x9C"; break;     // Ü
                case 0xDD: result += "\xC3\x9D"; break;     // Ý
                case 0xDE: result += "\xC3\x9E"; break;     // Þ
                case 0xDF: result += "\xC3\x9F"; break;     // ß
                case 0xE0: result += "\xC3\xA0"; break;     // à
                case 0xE1: result += "\xC3\xA1"; break;     // á
                case 0xE2: result += "\xC3\xA2"; break;     // â
                case 0xE3: result += "\xC3\xA3"; break;     // ã
                case 0xE4: result += "\xC3\xA4"; break;     // ä
                case 0xE5: result += "\xC3\xA5"; break;     // å
                case 0xE6: result += "\xC3\xA6"; break;     // æ
                case 0xE7: result += "\xC3\xA7"; break;     // ç
                case 0xE8: result += "\xC3\xA8"; break;     // è
                case 0xE9: result += "\xC3\xA9"; break;     // é
                case 0xEA: result += "\xC3\xAA"; break;     // ê
                case 0xEB: result += "\xC3\xAB"; break;     // ë
                case 0xEC: result += "\xC3\xAC"; break;     // ì
                case 0xED: result += "\xC3\xAD"; break;     // í
                case 0xEE: result += "\xC3\xAE"; break;     // î
                case 0xEF: result += "\xC3\xAF"; break;     // ï
                case 0xF0: result += "\xC3\xB0"; break;     // ð
                case 0xF1: result += "\xC3\xB1"; break;     // ñ
                case 0xF2: result += "\xC3\xB2"; break;     // ò
                case 0xF3: result += "\xC3\xB3"; break;     // ó
                case 0xF4: result += "\xC3\xB4"; break;     // ô
                case 0xF5: result += "\xC3\xB5"; break;     // õ
                case 0xF6: result += "\xC3\xB6"; break;     // ö
                case 0xF7: result += "\xC3\xB7"; break;     // ÷
                case 0xF8: result += "\xC3\xB8"; break;     // ø
                case 0xF9: result += "\xC3\xB9"; break;     // ù
                case 0xFA: result += "\xC3\xBA"; break;     // ú
                case 0xFB: result += "\xC3\xBB"; break;     // û
                case 0xFC: result += "\xC3\xBC"; break;     // ü
                case 0xFD: result += "\xC3\xBD"; break;     // ý
                case 0xFE: result += "\xC3\xBE"; break;     // þ
                case 0xFF: result += "\xC3\xBF"; break;     // ÿ
                default: result += c; break;
            }
        }
    }
    return result;
}

Napi::Value iRacingSdkNode::GetSessionData(const Napi::CallbackInfo &info)
{
#ifndef IRDASHIES_TAPE_CONTROLS
  if (_waiter) {
    _lastSessionCt = _capture.valid ? _capture.header.sessionInfoUpdate : -1;
    return Napi::String::New(info.Env(), ConvertToUTF8(_waiter->sessionText()));
  }
#endif
  int latestUpdate = irsdk_getSessionInfoStrUpdate();
  if (this->_lastSessionCt != latestUpdate) {
    printf("Session data has been updated (prev: %d, new: %d)\n", this->_lastSessionCt, latestUpdate);
    this->_lastSessionCt = latestUpdate;
    this->_sessionData = irsdk_getSessionInfoStr();
  }
  const char *session = this->_sessionData;
  if (session == NULL) {
    return Napi::String::New(info.Env(), "");
  }
  
  // Preserve UTF-8 names while supporting legacy Windows-1252 session text.
  std::string utf8Session = ConvertToUTF8(session);
  return Napi::String::New(info.Env(), utf8Session.c_str());
}

Napi::Value iRacingSdkNode::GetTelemetryVar(const Napi::CallbackInfo &info)
{
  Napi::Env env = info.Env();

  // S2 hardening: varIndex was previously uninitialised when the common
  // numeric-arg path was taken, leaving a garbage value on the stack
  // that flowed into GetTelemetryVarByIndex. Initialise to 0 and extract
  // the actual value from info[0] when it's a valid number; out-of-range
  // values are caught defensively by GetTelemetryVarByIndex below.
  int varIndex = 0;
  if (info.Length() > 0) {
    if (info[0].IsString()) {
      std::string nameStr = info[0].As<Napi::String>().Utf8Value();
      return this->GetTelemetryVar(env, nameStr.c_str());
    }
    if (info[0].IsNumber()) {
      varIndex = info[0].As<Napi::Number>().Int32Value();
    }
    // Any other type falls through with varIndex = 0.
  }

  return this->GetTelemetryVarByIndex(env, varIndex);
}

Napi::Value iRacingSdkNode::GetTelemetryData(const Napi::CallbackInfo &info)
{
  auto env = info.Env();
  if (!this->_capture.valid) {
    this->ResetTelemetryCache();
    return Napi::Object::New(env);
  }

  const int count = static_cast<int>(this->_capture.variables.size());
  const auto sdkString = [env](const char *text, std::size_t capacity) {
    const auto *end = static_cast<const char *>(std::memchr(text, '\0', capacity));
    return Napi::String::New(env, text, end ? static_cast<std::size_t>(end - text) : capacity);
  };

  bool matches = !this->_telemetryFrame.IsEmpty() &&
                 static_cast<int>(this->_telemetryCache.size()) == count;
  for (int i = 0; matches && i < count; i++) {
    const auto *var = irdashies::irsdk::capturedVariable(this->_capture, i);
    const auto &entry = this->_telemetryCache[static_cast<std::size_t>(i)];
    if (!var) {
      matches = !entry.available;
      continue;
    }
    std::size_t dataSize = 0;
    const bool inRange = irdashies::irsdk::variableRange(
        *var, this->_capture.data.size(), dataSize);
    matches = inRange && entry.available && entry.dataSize == dataSize &&
              entry.offset == var->offset && entry.count == var->count &&
              entry.type == var->type &&
              entry.countAsTime == (var->countAsTime != 0) &&
              std::memcmp(entry.name, var->name, sizeof(var->name)) == 0 &&
              std::memcmp(entry.description, var->desc, sizeof(var->desc)) == 0 &&
              std::memcmp(entry.unit, var->unit, sizeof(var->unit)) == 0;
  }

  if (!matches) {
    this->ResetTelemetryCache();
    auto frame = Napi::Object::New(env);
    for (int i = 0; i < count; i++) {
      const auto *var = irdashies::irsdk::capturedVariable(this->_capture, i);
      std::size_t dataSize = 0;
      if (!var || !irdashies::irsdk::variableRange(
                      *var, this->_capture.data.size(), dataSize)) {
        TelemetryVarCacheEntry unavailable{};
        unavailable.available = false;
        this->_telemetryCache.push_back(std::move(unavailable));
        continue;
      }

      auto telemVariable = Napi::Object::New(env);
      telemVariable.Set("countAsTime", var->countAsTime);
      telemVariable.Set("length", var->count);
      telemVariable.Set("name", sdkString(var->name, sizeof(var->name)));
      telemVariable.Set("description", sdkString(var->desc, sizeof(var->desc)));
      telemVariable.Set("unit", sdkString(var->unit, sizeof(var->unit)));
      telemVariable.Set("varType", var->type);
      auto entryVal = Napi::ArrayBuffer::New(env, dataSize);
      std::memcpy(entryVal.Data(), this->_capture.data.data() + var->offset, dataSize);
      telemVariable.Set("value", entryVal);
      frame.Set(telemVariable.Get("name"), telemVariable);

      TelemetryVarCacheEntry entry{};
      entry.object = Napi::Persistent(telemVariable);
      entry.buffer = Napi::Persistent(entryVal);
      entry.dataSize = dataSize;
      entry.offset = var->offset;
      entry.count = var->count;
      entry.type = var->type;
      entry.countAsTime = var->countAsTime != 0;
      entry.available = true;
      std::memcpy(entry.name, var->name, sizeof(var->name));
      std::memcpy(entry.description, var->desc, sizeof(var->desc));
      std::memcpy(entry.unit, var->unit, sizeof(var->unit));
      this->_telemetryCache.push_back(std::move(entry));
    }
    this->_telemetryFrame = Napi::Persistent(frame);
  } else {
    for (const auto &entry : this->_telemetryCache) {
      if (!entry.available) continue;
      auto buffer = entry.buffer.Value();
      std::memcpy(buffer.Data(), this->_capture.data.data() + entry.offset, entry.dataSize);
    }
  }

  return this->_telemetryFrame.Value();
}

void iRacingSdkNode::ResetTelemetryCache()
{
  this->_telemetryCache.clear();
  this->_telemetryFrame = Napi::ObjectReference();
  this->_telemetryDataViewCache.clear();
  this->_telemetryDataViewFrame = Napi::ObjectReference();
  this->_telemetryDataViewBuffer = Napi::Reference<Napi::ArrayBuffer>();
}

// Helpers
Napi::Value iRacingSdkNode::GetTelemetryDataView(const Napi::CallbackInfo &info)
{
  auto env = info.Env();
  if (!this->_capture.valid) {
    this->ResetTelemetryCache();
    return Napi::Object::New(env);
  }

  bool matches = !this->_telemetryDataViewFrame.IsEmpty() &&
                 this->_telemetryDataViewCache.size() == this->_capture.variables.size();
  if (matches) {
    auto frameBuffer = this->_telemetryDataViewBuffer.Value();
    matches = frameBuffer.ByteLength() == this->_capture.data.size();
  }
  for (std::size_t i = 0; matches && i < this->_capture.variables.size(); ++i) {
    const auto *var = irdashies::irsdk::capturedVariable(this->_capture, static_cast<int>(i));
    const auto &entry = this->_telemetryDataViewCache[i];
    if (!var) {
      matches = !entry.available;
      continue;
    }
    std::size_t dataSize = 0;
    const bool inRange = irdashies::irsdk::variableRange(
        *var, this->_capture.data.size(), dataSize);
    matches = inRange && entry.available && entry.dataSize == dataSize &&
              entry.offset == var->offset && entry.count == var->count &&
              entry.type == var->type &&
              entry.countAsTime == (var->countAsTime != 0) &&
              std::memcmp(entry.name, var->name, sizeof(var->name)) == 0 &&
              std::memcmp(entry.description, var->desc, sizeof(var->desc)) == 0 &&
              std::memcmp(entry.unit, var->unit, sizeof(var->unit)) == 0;
  }
  if (matches) {
    auto frameBuffer = this->_telemetryDataViewBuffer.Value();
    std::memcpy(frameBuffer.Data(), this->_capture.data.data(), frameBuffer.ByteLength());
    return this->_telemetryDataViewFrame.Value();
  }

  this->ResetTelemetryCache();
  auto frameBuffer = Napi::ArrayBuffer::New(env, this->_capture.data.size());
  std::memcpy(frameBuffer.Data(), this->_capture.data.data(), this->_capture.data.size());
  auto result = Napi::Object::New(env);
  for (std::size_t i = 0; i < this->_capture.variables.size(); ++i) {
    const auto *var = irdashies::irsdk::capturedVariable(this->_capture, static_cast<int>(i));
    std::size_t dataSize = 0;
    if (!var || !irdashies::irsdk::variableRange(
                    *var, this->_capture.data.size(), dataSize)) {
      TelemetryDataViewCacheEntry entry{};
      entry.available = false;
      this->_telemetryDataViewCache.push_back(std::move(entry));
      continue;
    }

    auto variable = this->GetTelemetryVarByIndex(env, static_cast<int>(i), &frameBuffer);
    result.Set(variable.Get("name"), variable);
    TelemetryDataViewCacheEntry entry{};
    entry.object = Napi::Persistent(variable);
    entry.dataSize = dataSize;
    entry.offset = var->offset;
    entry.count = var->count;
    entry.type = var->type;
    entry.countAsTime = var->countAsTime != 0;
    entry.available = true;
    std::memcpy(entry.name, var->name, sizeof(var->name));
    std::memcpy(entry.description, var->desc, sizeof(var->desc));
    std::memcpy(entry.unit, var->unit, sizeof(var->unit));
    this->_telemetryDataViewCache.push_back(std::move(entry));
  }
  this->_telemetryDataViewFrame = Napi::Persistent(result);
  this->_telemetryDataViewBuffer = Napi::Persistent(frameBuffer);
  return this->_telemetryDataViewFrame.Value();
}

Napi::Value iRacingSdkNode::__GetTelemetryTypes(const Napi::CallbackInfo &info)
{
  auto env = info.Env();
  auto result = Napi::Object::New(env);

  if (!this->_capture.valid) return result;
  const int count = static_cast<int>(this->_capture.variables.size());
  for (int i = 0; i < count; i++) {
    const auto* var = irdashies::irsdk::capturedVariable(this->_capture, i);
    if (var) {
      const auto* end = static_cast<const char*>(std::memchr(var->name, '\0', sizeof(var->name)));
      const auto length = end ? static_cast<std::size_t>(end - var->name) : sizeof(var->name);
      result.Set(Napi::String::New(env, var->name, length), Napi::Number::New(env, var->type));
    }
  }

  return result;
}


// ---------------------------
// Helper functions
// ---------------------------
Napi::Object iRacingSdkNode::GetTelemetryVarByIndex(const Napi::Env env, int index,
    const Napi::ArrayBuffer* frameBuffer)
{
  auto telemVar = Napi::Object::New(env);

  const auto* headerVar = irdashies::irsdk::capturedVariable(this->_capture, index);
  if (!headerVar) return telemVar;
  std::size_t dataSize = 0;
  if (!irdashies::irsdk::variableRange(*headerVar, this->_capture.data.size(), dataSize)) {
    return telemVar;
  }

  // Fixed-size SDK strings need not contain a terminator in malformed metadata.
  const auto sdkString = [env](const char* text, std::size_t capacity) {
    const auto* end = static_cast<const char*>(std::memchr(text, '\0', capacity));
    return Napi::String::New(env, text, end ? static_cast<std::size_t>(end - text) : capacity);
  };
  telemVar.Set("countAsTime", headerVar->countAsTime);
  telemVar.Set("length", headerVar->count);
  telemVar.Set("name", sdkString(headerVar->name, sizeof(headerVar->name)));
  telemVar.Set("description", sdkString(headerVar->desc, sizeof(headerVar->desc)));
  telemVar.Set("unit", sdkString(headerVar->unit, sizeof(headerVar->unit)));
  telemVar.Set("varType", headerVar->type);

  if (frameBuffer) {
    telemVar.Set("value", Napi::Uint8Array::New(env, dataSize, *frameBuffer, headerVar->offset));
  } else {
    auto entryVal = Napi::ArrayBuffer::New(env, dataSize);
    memcpy(entryVal.Data(), this->_capture.data.data() + headerVar->offset, dataSize);
    telemVar.Set("value", entryVal);
  }
  return telemVar;
}

Napi::Object iRacingSdkNode::GetTelemetryVar(const Napi::Env env, const char *varName)
{
  if (varName && this->_capture.valid) {
    for (std::size_t i = 0; i < this->_capture.variables.size(); ++i) {
      if (std::strncmp(varName, this->_capture.variables[i].name, IRSDK_MAX_STRING) == 0) {
        return this->GetTelemetryVarByIndex(env, static_cast<int>(i));
      }
    }
  }
  return Napi::Object::New(env);
}

Napi::Object InitAll(Napi::Env env, Napi::Object exports)
{
  iRacingSdkNode::Init(env, exports);
  return exports;
}

NODE_API_MODULE(NODE_GYP_MODULE_NAME, InitAll);
