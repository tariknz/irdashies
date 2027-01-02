#include "lmu_node.h"
#include "lmu_source.h"
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstring>
#include <string>

namespace
{
std::string ReadCString(const char *ptr, size_t maxLen)
{
  size_t len = 0;
  while (len < maxLen && ptr[len] != '\0')
    ++len;
  return std::string(ptr, len);
}

void SetString(Napi::Object &obj, const char *key, const char *ptr, size_t maxLen)
{
  obj.Set(key, Napi::String::New(obj.Env(), ReadCString(ptr, maxLen).c_str()));
}

template <typename Array, typename Value>
Array HeldArray(Napi::Env env, Napi::Reference<Array> &held, const Value *values, size_t length)
{
  if (!held.IsEmpty())
  {
    Array array = held.Value();
    if (array.ElementLength() == length &&
        std::memcmp(array.Data(), values, length * sizeof(Value)) == 0)
      return array;
  }
  Array array = Array::New(env, length);
  std::memcpy(array.Data(), values, length * sizeof(Value));
  held = Napi::Persistent(array);
  return array;
}

void SetVect3(Napi::Object &obj, const char *key, const LMUVect3 &v)
{
  auto arr = Napi::Float64Array::New(obj.Env(), 3);
  arr[0] = v.x;
  arr[1] = v.y;
  arr[2] = v.z;
  obj.Set(key, arr);
}

// LMU fills the event block with a list: each word holds the number of an
// event it is reporting, and unused words hold 16, one past the last event.
// LMUEvent's field names give those numbers by position, but the fields are
// not counters, and most of them read 16 for good.
bool ReportsEndSession(const LMUEvent &events)
{
  constexpr uint32_t kUnused = 16;
  constexpr uint32_t kEndSession =
      offsetof(LMUEvent, SME_END_SESSION) / sizeof(uint32_t);
  uint32_t words[kUnused];
  static_assert(sizeof(words) == sizeof(events), "one word per event");
  std::memcpy(words, &events, sizeof(words));
  bool found = false;
  for (const uint32_t word : words)
  {
    if (word > kUnused)
      return false;
    found = found || word == kEndSession;
  }
  return found;
}
} // namespace

Napi::Object LmuSdkNode::Init(Napi::Env env, Napi::Object exports)
{
  Napi::Function func = DefineClass(env, "LmuSdkNode", {
    InstanceMethod("start", &LmuSdkNode::Start),
    InstanceMethod("stop", &LmuSdkNode::Stop),
    InstanceMethod("isRunning", &LmuSdkNode::IsRunning),
    InstanceMethod("read", &LmuSdkNode::Read),
    InstanceMethod("readSession", &LmuSdkNode::ReadSession),
    InstanceMethod("readRest", &LmuSdkNode::ReadRest),
    InstanceMethod("readRestRevision", &LmuSdkNode::ReadRestRevision),
    InstanceMethod("readRestSession", &LmuSdkNode::ReadRestSession),
  });

  Napi::FunctionReference *constructor = new Napi::FunctionReference();
  *constructor = Napi::Persistent(func);
  env.SetInstanceData(constructor);

  exports.Set("LmuSdkNode", func);
  return exports;
}

LmuSdkNode::LmuSdkNode(const Napi::CallbackInfo &info)
  : Napi::ObjectWrap<LmuSdkNode>(info)
  , _snapshot{}
  , _hasSnapshot(false)
{
}

LmuSdkNode::~LmuSdkNode()
{
  Unmap();
}

Napi::Value LmuSdkNode::Start(const Napi::CallbackInfo &info)
{
  auto env = info.Env();
  if (IsLive())
    return Napi::Boolean::New(env, true);

  Unmap();

  if (!_source.open())
    return Napi::Boolean::New(env, false);

  CaptureSnapshot();
  _classIds.clear();
  return Napi::Boolean::New(env, true);
}

void LmuSdkNode::Unmap()
{
  _hasSnapshot = false;
  _source.close();
  _classIds.clear();
}

Napi::Value LmuSdkNode::Stop(const Napi::CallbackInfo &info)
{
  Unmap();
  return Napi::Boolean::New(info.Env(), true);
}

/**
 * The most recent recorded REST body for a path, or null.
 *
 * Only a tape has these. The live build returns null for everything, because
 * it reaches LMU's REST API over HTTP from the JS side; the tape build serves
 * what it recorded, which is what lets a recording reproduce a session whose
 * behaviour depended on it. See lmu_source.h.
 */
Napi::Value LmuSdkNode::ReadRest(const Napi::CallbackInfo &info)
{
  auto env = info.Env();
  if (info.Length() < 1 || !info[0].IsString())
    return env.Null();

  const std::string path = info[0].As<Napi::String>().Utf8Value();
  std::string body;
  if (!_source.restBody(path, body))
    return env.Null();
  return Napi::String::New(env, body);
}

Napi::Value LmuSdkNode::ReadRestRevision(const Napi::CallbackInfo &info)
{
  auto env = info.Env();
  if (info.Length() < 1 || !info[0].IsString())
    return Napi::Number::New(env, 0);

  const std::string path = info[0].As<Napi::String>().Utf8Value();
  std::uint64_t revision = 0;
  if (!_source.restRevision(path, revision))
    return Napi::Number::New(env, 0);
  return Napi::Number::New(env, static_cast<double>(revision));
}

Napi::Value LmuSdkNode::ReadRestSession(const Napi::CallbackInfo &info)
{
  auto env = info.Env();
  if (info.Length() < 1 || !info[0].IsString())
    return Napi::Number::New(env, 0);

  const std::string path = info[0].As<Napi::String>().Utf8Value();
  std::uint32_t session = 0;
  if (!_source.restSession(path, session))
    return Napi::Number::New(env, 0);
  return Napi::Number::New(env, static_cast<double>(session));
}

Napi::Value LmuSdkNode::IsRunning(const Napi::CallbackInfo &info)
{
  CaptureSnapshot();
  return Napi::Boolean::New(info.Env(), IsLive());
}

bool LmuSdkNode::IsLive() const
{
  if (!_hasSnapshot || _snapshot.generic.gameVersion <= 0)
    return false;

  return _source.isLive(_snapshot);
}

bool LmuSdkNode::CaptureSnapshot()
{
  // Coherence, retries and the live-window check belong to whichever source
  // this build linked; see lmu_source.h.
  if (!_source.capture(_snapshot))
    return false;

  _hasSnapshot = true;
  return true;
}

int LmuSdkNode::GetClassId(const char *className) const
{
  std::string name(className);
  auto it = _classIds.find(name);
  if (it != _classIds.end())
    return it->second;
  int id = static_cast<int>(_classIds.size());
  _classIds[name] = id;
  return id;
}

int LmuSdkNode::VehicleCount() const
{
  return std::clamp<int>(
      _snapshot.scoring.scoringInfo.mNumVehicles, 0, LMU_MAX_VEHICLES);
}

const LMUVehicleTelemetry *LmuSdkNode::GetPlayerTelemetry() const
{
  const auto &telem = _snapshot.telemetry;
  if (!telem.playerHasVehicle)
    return NULL;
  uint8_t idx = telem.playerVehicleIdx;
  if (idx >= LMU_MAX_VEHICLES)
    return NULL;
  return &telem.telemInfo[idx];
}

const LMUVehicleTelemetry *LmuSdkNode::GetVehicleTelemetryById(int id) const
{
  const int count = std::clamp<int>(
      _snapshot.telemetry.activeVehicles, 0, LMU_MAX_VEHICLES);
  for (int index = 0; index < count; ++index)
  {
    if (_snapshot.telemetry.telemInfo[index].mID == id)
      return &_snapshot.telemetry.telemInfo[index];
  }
  return NULL;
}

void LmuSdkNode::FillVehicleArrays(Napi::Object &out)
{
  auto env = out.Env();
  _vehicleArrays.Rewind();
  const auto &scoring = _snapshot.scoring;
  const int count = VehicleCount();

  // Build arrays indexed by the vehicle's slot id (mID), so a given CarIdx
  // maps to the same slot every frame. 104 slots matches iRacing's fixed
  // 64-slot assumption closely enough: consumers iterate arr.length.
  int cap = 0;
  for (int i = 0; i < count; ++i)
  {
    const int id = scoring.vehScoringInfo[i].mID;
    if (id >= 0 && id < LMU_MAX_VEHICLES && id + 1 > cap)
      cap = id + 1;
  }

  auto ids = _vehicleArrays.Take<int32_t>(env, cap);
  auto isPlayer = _vehicleArrays.Take<uint8_t>(env, cap);
  auto places = _vehicleArrays.Take<int32_t>(env, cap);
  auto lapDistPct = _vehicleArrays.Take<double>(env, cap, -1.0);
  auto pathLateral = _vehicleArrays.Take<double>(env, cap, NAN);
  auto trackEdge = _vehicleArrays.Take<double>(env, cap, NAN);
  auto scoringPosX = _vehicleArrays.Take<double>(env, cap, NAN);
  auto scoringPosZ = _vehicleArrays.Take<double>(env, cap, NAN);
  auto totalLaps = _vehicleArrays.Take<int32_t>(env, cap);
  auto bestLapTime = _vehicleArrays.Take<double>(env, cap);
  auto lastLapTime = _vehicleArrays.Take<double>(env, cap);
  auto inPits = _vehicleArrays.Take<uint8_t>(env, cap);
  auto inGarageStall = _vehicleArrays.Take<uint8_t>(env, cap);
  auto pitState = _vehicleArrays.Take<uint8_t>(env, cap);
  auto classId = _vehicleArrays.Take<int32_t>(env, cap);
  auto timeIntoLap = _vehicleArrays.Take<double>(env, cap);
  auto estimatedLapTime = _vehicleArrays.Take<double>(env, cap);
  auto timeBehindNext = _vehicleArrays.Take<double>(env, cap);
  auto timeBehindLeader = _vehicleArrays.Take<double>(env, cap);
  auto lapsBehindNext = _vehicleArrays.Take<int32_t>(env, cap);
  auto lapsBehindLeader = _vehicleArrays.Take<int32_t>(env, cap);
  auto qualification = _vehicleArrays.Take<double>(env, cap);
  auto finishStatus = _vehicleArrays.Take<int32_t>(env, cap);
  auto individualPhase = _vehicleArrays.Take<int32_t>(env, cap);
  auto lapStartET = _vehicleArrays.Take<double>(env, cap);
  auto sector = _vehicleArrays.Take<int32_t>(env, cap);
  auto flag = _vehicleArrays.Take<uint8_t>(env, cap);
  auto underYellow = _vehicleArrays.Take<uint8_t>(env, cap);
  auto bestSector1 = _vehicleArrays.Take<double>(env, cap);
  auto bestSector2 = _vehicleArrays.Take<double>(env, cap);
  auto lastSector1 = _vehicleArrays.Take<double>(env, cap);
  auto lastSector2 = _vehicleArrays.Take<double>(env, cap);
  auto curSector1 = _vehicleArrays.Take<double>(env, cap);
  auto curSector2 = _vehicleArrays.Take<double>(env, cap);
  auto telemetryAvailable = _vehicleArrays.Take<uint8_t>(env, cap);
  auto posX = _vehicleArrays.Take<double>(env, cap);
  auto posZ = _vehicleArrays.Take<double>(env, cap);
  auto oriX = _vehicleArrays.Take<double>(env, cap);
  auto oriZ = _vehicleArrays.Take<double>(env, cap);
  // From the 100 Hz telemetry block, unlike everything above it, which comes
  // from 5 Hz scoring. These are what let a consumer integrate an opponent's
  // lap position between scoring updates the way the player's already is.
  auto vehSpeed = _vehicleArrays.Take<double>(env, cap);
  auto lapNumber = _vehicleArrays.Take<int32_t>(env, cap);
  auto elapsedTime = _vehicleArrays.Take<double>(env, cap);
  auto unfilteredThrottle = _vehicleArrays.Take<double>(env, cap, -1.0);
  auto unfilteredBrake = _vehicleArrays.Take<double>(env, cap, -1.0);
  auto gear = _vehicleArrays.Take<int32_t>(env, cap);
  auto absActive = _vehicleArrays.Take<uint8_t>(env, cap);
  auto lapInvalidated = _vehicleArrays.Take<uint8_t>(env, cap);
  auto countLapFlag = _vehicleArrays.Take<uint8_t>(env, cap);
  // Four entries per slot, at id * 4 + wheel, in the sim's own wheel order
  // (FL, FR, RL, RR). Pre-filled with -1 rather than 0, because 0 is a real
  // compound: a car with no telemetry block this frame has to be
  // distinguishable from one on the first compound in the list.
  auto wheelCompounds = _vehicleArrays.Take<int16_t>(env, cap * 4, static_cast<int16_t>(-1));
  // Track-limit infringements, counted in the sim's own steps rather than in
  // points: the divisor is mTrackLimitsStepsPerPoint on the scoring block.
  // -1 for a car with no telemetry block, since 0 steps is a clean car.
  auto trackLimitsSteps = _vehicleArrays.Take<int16_t>(env, cap, static_cast<int16_t>(-1));
  // Fuel as the sim quantises it: a byte over 255, not a percentage. From
  // scoring, so every car in this loop has one and no sentinel is needed.
  // Outstanding penalties per car. A count, not a kind: scoring has no
  // field for which penalty it is. See lmu/penalty.ts for where the kind
  // comes from (see types/lmu/penalty.ts).
  auto numPenalties = _vehicleArrays.Take<int32_t>(env, cap);
  auto fuelFraction = _vehicleArrays.Take<uint8_t>(env, cap);
  // Virtual energy, already a fraction. From the telemetry block, so -1 where
  // a car has none this frame -- 0 is an empty battery, not a missing one.
  auto virtualEnergy = _vehicleArrays.Take<double>(env, cap, -1.0);

  for (int i = 0; i < count; ++i)
  {
    const auto &v = scoring.vehScoringInfo[i];
    const int id = v.mID;
    if (id < 0 || id >= LMU_MAX_VEHICLES)
      continue;
    ids[id] = v.mID;
    isPlayer[id] = v.mIsPlayer ? 1 : 0;
    places[id] = v.mPlace;
    lapDistPct[id] = scoring.scoringInfo.mLapDist > 0.0
        ? std::clamp(v.mLapDist / scoring.scoringInfo.mLapDist, 0.0, 1.0)
        : 0.0;
    pathLateral[id] = v.mPathLateral;
    trackEdge[id] = v.mTrackEdge;
    scoringPosX[id] = v.mPos.x;
    scoringPosZ[id] = v.mPos.z;
    totalLaps[id] = v.mTotalLaps;
    bestLapTime[id] = v.mBestLapTime;
    lastLapTime[id] = v.mLastLapTime;
    inPits[id] = v.mInPits ? 1 : 0;
    inGarageStall[id] = v.mInGarageStall ? 1 : 0;
    pitState[id] = v.mPitState;
    classId[id] = GetClassId(v.mVehicleClass);
    timeIntoLap[id] = v.mTimeIntoLap;
    estimatedLapTime[id] = v.mEstimatedLapTime;
    timeBehindNext[id] = v.mTimeBehindNext;
    timeBehindLeader[id] = v.mTimeBehindLeader;
    lapsBehindNext[id] = v.mLapsBehindNext;
    lapsBehindLeader[id] = v.mLapsBehindLeader;
    qualification[id] = v.mQualification;
    finishStatus[id] = v.mFinishStatus;
    individualPhase[id] = v.mIndividualPhase;
    lapStartET[id] = v.mLapStartET;
    sector[id] = v.mSector;
    flag[id] = v.mFlag;
    underYellow[id] = v.mUnderYellow ? 1 : 0;
    fuelFraction[id] = v.mFuelFraction;
    countLapFlag[id] = v.mCountLapFlag;
    numPenalties[id] = v.mNumPenalties;
    bestSector1[id] = v.mBestSector1;
    bestSector2[id] = v.mBestSector2;
    lastSector1[id] = v.mLastSector1;
    lastSector2[id] = v.mLastSector2;
    curSector1[id] = v.mCurSector1;
    curSector2[id] = v.mCurSector2;
    const auto *telemetryVehicle = GetVehicleTelemetryById(id);
    if (telemetryVehicle != NULL)
    {
      telemetryAvailable[id] = 1;
      posX[id] = telemetryVehicle->mPos.x;
      posZ[id] = telemetryVehicle->mPos.z;
      oriX[id] = telemetryVehicle->mOri[2].x;
      oriZ[id] = telemetryVehicle->mOri[2].z;
      const double vx = telemetryVehicle->mLocalVel.x;
      const double vy = telemetryVehicle->mLocalVel.y;
      const double vz = telemetryVehicle->mLocalVel.z;
      vehSpeed[id] = std::sqrt(vx * vx + vy * vy + vz * vz);
      lapNumber[id] = telemetryVehicle->mLapNumber;
      elapsedTime[id] = telemetryVehicle->mElapsedTime;
      unfilteredThrottle[id] = telemetryVehicle->mUnfilteredThrottle;
      unfilteredBrake[id] = telemetryVehicle->mUnfilteredBrake;
      gear[id] = telemetryVehicle->mGear;
      absActive[id] = telemetryVehicle->mABSActive ? 1 : 0;
      lapInvalidated[id] = telemetryVehicle->mLapInvalidated ? 1 : 0;
      for (int wheel = 0; wheel < 4; ++wheel)
        wheelCompounds[id * 4 + wheel] =
            telemetryVehicle->mWheels[wheel].mCompoundIndex;
      trackLimitsSteps[id] = telemetryVehicle->mTrackLimitsSteps;
      virtualEnergy[id] = telemetryVehicle->mVirtualEnergy;
    }
  }

  out.Set("vehIds", ids);
  out.Set("vehIsPlayer", isPlayer);
  out.Set("vehPlaces", places);
  out.Set("vehLapDistPct", lapDistPct);
  out.Set("vehPathLateral", pathLateral);
  out.Set("vehTrackEdge", trackEdge);
  out.Set("vehScoringPosX", scoringPosX);
  out.Set("vehScoringPosZ", scoringPosZ);
  out.Set("vehTotalLaps", totalLaps);
  out.Set("vehBestLapTime", bestLapTime);
  out.Set("vehLastLapTime", lastLapTime);
  out.Set("vehInPits", inPits);
  out.Set("vehInGarageStall", inGarageStall);
  out.Set("vehPitState", pitState);
  out.Set("vehClass", classId);
  out.Set("vehTimeIntoLap", timeIntoLap);
  out.Set("vehEstimatedLapTime", estimatedLapTime);
  out.Set("vehTimeBehindNext", timeBehindNext);
  out.Set("vehTimeBehindLeader", timeBehindLeader);
  out.Set("vehLapsBehindNext", lapsBehindNext);
  out.Set("vehLapsBehindLeader", lapsBehindLeader);
  out.Set("vehQualification", qualification);
  out.Set("vehFinishStatus", finishStatus);
  out.Set("vehIndividualPhase", individualPhase);
  out.Set("vehLapStartET", lapStartET);
  out.Set("vehSector", sector);
  out.Set("vehFlag", flag);
  out.Set("vehUnderYellow", underYellow);
  out.Set("vehBestSector1", bestSector1);
  out.Set("vehBestSector2", bestSector2);
  out.Set("vehLastSector1", lastSector1);
  out.Set("vehLastSector2", lastSector2);
  out.Set("vehCurSector1", curSector1);
  out.Set("vehCurSector2", curSector2);
  out.Set("vehTelemetryAvailable", telemetryAvailable);
  out.Set("vehPosX", posX);
  out.Set("vehPosZ", posZ);
  out.Set("vehOriX", oriX);
  out.Set("vehOriZ", oriZ);
  out.Set("vehSpeed", vehSpeed);
  out.Set("vehLapNumber", lapNumber);
  out.Set("vehElapsedTime", elapsedTime);
  out.Set("vehUnfilteredThrottle", unfilteredThrottle);
  out.Set("vehUnfilteredBrake", unfilteredBrake);
  out.Set("vehGear", gear);
  out.Set("vehAbsActive", absActive);
  out.Set("vehLapInvalidated", lapInvalidated);
  out.Set("vehCountLapFlag", countLapFlag);
  out.Set("vehWheelCompounds", wheelCompounds);
  out.Set("vehTrackLimitsSteps", trackLimitsSteps);
  out.Set("vehNumPenalties", numPenalties);
  out.Set("vehFuelFraction", fuelFraction);
  out.Set("vehVirtualEnergy", virtualEnergy);
}

Napi::Value LmuSdkNode::Read(const Napi::CallbackInfo &info)
{
  auto env = info.Env();
  auto out = Napi::Object::New(env);
  const bool captured = CaptureSnapshot();
  out.Set("running", captured && IsLive());

  if (!captured || !IsLive())
    return out;

  const auto &scoring = _snapshot.scoring.scoringInfo;

  out.Set("gameVersion", _snapshot.generic.gameVersion);
  out.Set("sessionEnded", ReportsEndSession(_snapshot.generic.events));
  // Scoring's write counter, for telling a session that has stopped being
  // scored from one that is simply quiet.
  out.Set("scoringUpdates", _snapshot.generic.events.SME_UPDATE_SCORING);
  SetString(out, "trackName", scoring.mTrackName, sizeof(scoring.mTrackName));
  SetString(out, "playerName", scoring.mPlayerName, sizeof(scoring.mPlayerName));
  SetString(out, "serverName", scoring.mServerName, sizeof(scoring.mServerName));
  out.Set("session", scoring.mSession);
  out.Set("currentET", scoring.mCurrentET);
  // Empty after most scoring updates, so the string is only made when there is
  // something to read.
  const auto &results = _snapshot.scoring.scoringStream;
  if (results[0] != 0)
    SetString(out, "resultsStream", reinterpret_cast<const char *>(results), sizeof(results));
  out.Set("endET", scoring.mEndET);
  out.Set("maxLaps", scoring.mMaxLaps);
  out.Set("lapDist", scoring.mLapDist);
  out.Set("numVehicles", scoring.mNumVehicles);
  out.Set("gamePhase", scoring.mGamePhase);
  out.Set("yellowFlagState", scoring.mYellowFlagState);
  auto sectorFlags = Napi::Uint8Array::New(env, 3);
  for (size_t i = 0; i < 3; ++i)
    sectorFlags[i] = scoring.mSectorFlag[i];
  out.Set("sectorFlags", sectorFlags);
  out.Set("inRealtime", scoring.mInRealtime);
  out.Set("gameMode", scoring.mGameMode);
  out.Set("isFixedSetup", scoring.mIsFixedSetup);
  out.Set("maxPlayers", scoring.mMaxPlayers);
  out.Set("sessionTimeRemaining", scoring.mSessionTimeRemaining);
  out.Set("timeOfDay", scoring.mTimeOfDay);
  out.Set("trackGripLevel", scoring.mTrackGripLevel);
  // The scale of the track-limits penalty system: how many infringement steps
  // make one point, and how many make a penalty. Both are needed to read
  // mTrackLimitsSteps -- the steps alone have no meaning.
  out.Set("trackLimitsStepsPerPoint", scoring.mTrackLimitsStepsPerPoint);
  out.Set(
      "trackLimitsStepsPerPenalty", scoring.mTrackLimitsStepsPerPenalty);
  out.Set("cloudCoverage", scoring.mCloudCoverage);
  out.Set("raining", scoring.mRaining);
  out.Set("darkCloud", scoring.mDarkCloud);
  out.Set("ambientTemp", scoring.mAmbientTemp);
  out.Set("trackTemp", scoring.mTrackTemp);
  out.Set("minPathWetness", scoring.mMinPathWetness);
  out.Set("maxPathWetness", scoring.mMaxPathWetness);
  out.Set("avgPathWetness", scoring.mAvgPathWetness);
  SetVect3(out, "wind", scoring.mWind);

  const auto *player = GetPlayerTelemetry();
  out.Set(
      "playerVehicleIdx",
      player != NULL ? player->mID : -1);
  out.Set("playerHasVehicle", _snapshot.telemetry.playerHasVehicle);
  out.Set("activeVehicles", _snapshot.telemetry.activeVehicles);

  if (player != NULL)
  {
    out.Set("gear", player->mGear);
    out.Set("engineRPM", player->mEngineRPM);
    out.Set("engineWaterTemp", player->mEngineWaterTemp);
    out.Set("engineOilTemp", player->mEngineOilTemp);
    out.Set("overheating", player->mOverheating);
    out.Set("clutchRPM", player->mClutchRPM);
    out.Set("unfilteredThrottle", player->mUnfilteredThrottle);
    out.Set("unfilteredBrake", player->mUnfilteredBrake);
    out.Set("unfilteredSteering", player->mUnfilteredSteering);
    out.Set("unfilteredClutch", player->mUnfilteredClutch);
    out.Set("filteredThrottle", player->mFilteredThrottle);
    out.Set("filteredBrake", player->mFilteredBrake);
    out.Set("filteredSteering", player->mFilteredSteering);
    out.Set("filteredClutch", player->mFilteredClutch);
    out.Set("steeringShaftTorque", player->mSteeringShaftTorque);
    out.Set("fuel", player->mFuel);
    out.Set("fuelCapacity", player->mFuelCapacity);
    // Hypercars and LMDh are energy-limited rather than fuel-limited: the
    // regulated budget is virtual energy, and fuel is refilled as a
    // consequence of it. So a car can hold litres and still have nothing
    // left to spend. The capacity this is a fraction of comes from the
    // REST API as maxVirtualEnergy; this is the part only shared memory
    // has.
    out.Set("virtualEnergy", player->mVirtualEnergy);
    out.Set("stateOfCharge", player->mStateOfCharge);
    out.Set("regen", player->mRegen);
    out.Set("engineMaxRPM", player->mEngineMaxRPM);
    out.Set("rearBrakeBias", player->mRearBrakeBias);
    out.Set("lapNumber", player->mLapNumber);
    out.Set("elapsedTime", player->mElapsedTime);
    out.Set("lapStartET", player->mLapStartET);
    out.Set("currentSector", player->mCurrentSector);
    out.Set("lapInvalidated", player->mLapInvalidated);
    out.Set("speedLimiterActive", player->mSpeedLimiterActive);
    out.Set("speedLimiter", player->mSpeedLimiter);
    out.Set("absActive", player->mABSActive);
    out.Set("tcActive", player->mTCActive);
    // Driver-adjustable dials, each with the top of its own scale.
    //
    // The max is what says whether the car has the control at all: a car
    // without the dial leaves both the setting and its max at 0, so without
    // the max every LMU car would look like it had every control, all of
    // them reading 0 and reported as switched off.
    out.Set("abs", player->mABS);
    out.Set("absMax", player->mABSMax);
    out.Set("tc", player->mTC);
    out.Set("tcMax", player->mTCMax);
    out.Set("tcSlip", player->mTCSlip);
    out.Set("tcSlipMax", player->mTCSlipMax);
    out.Set("tcCut", player->mTCCut);
    out.Set("tcCutMax", player->mTCCutMax);
    out.Set("motorMap", player->mMotorMap);
    out.Set("motorMapMax", player->mMotorMapMax);
    out.Set("migration", player->mMigration);
    out.Set("migrationMax", player->mMigrationMax);
    out.Set("frontAntiSway", player->mFrontAntiSway);
    out.Set("frontAntiSwayMax", player->mFrontAntiSwayMax);
    out.Set("rearAntiSway", player->mRearAntiSway);
    out.Set("rearAntiSwayMax", player->mRearAntiSwayMax);
    out.Set("ignitionStarter", player->mIgnitionStarter);
    out.Set("maxGears", player->mMaxGears);
    out.Set("visualSteeringWheelRange", player->mVisualSteeringWheelRange);
    out.Set("deltaBest", player->mDeltaBest);
    out.Set("batteryChargeFraction", player->mBatteryChargeFraction);
    out.Set("turboBoostPressure", player->mTurboBoostPressure);
    SetString(out, "frontTireCompoundName", player->mFrontTireCompoundName, sizeof(player->mFrontTireCompoundName));
    SetString(out, "vehicleName", player->mVehicleName, sizeof(player->mVehicleName));
    SetVect3(out, "localAccel", player->mLocalAccel);

    auto tyreTemperature = Napi::Float64Array::New(env, 12);
    auto tyrePressure = Napi::Float64Array::New(env, 4);
    auto tyreWear = Napi::Float64Array::New(env, 4);
    auto brakePressure = Napi::Float64Array::New(env, 4);
    auto suspensionDeflection = Napi::Float64Array::New(env, 4);
    uint8_t wheelDetached[4];
    for (size_t i = 0; i < 4; ++i)
    {
      const auto &wheel = player->mWheels[i];
      for (size_t zone = 0; zone < 3; ++zone)
      {
        tyreTemperature[i * 3 + zone] = wheel.mTemperature[zone] - 273.15;
      }
      tyrePressure[i] = wheel.mPressure;
      tyreWear[i] = wheel.mWear;
      brakePressure[i] = wheel.mBrakePressure;
      suspensionDeflection[i] = wheel.mSuspensionDeflection;
      wheelDetached[i] = wheel.mDetached ? 1 : 0;
    }
    out.Set("tyreTemperature", tyreTemperature);
    out.Set("tyrePressure", tyrePressure);
    out.Set("tyreWear", tyreWear);
    out.Set("brakePressure", brakePressure);
    out.Set("suspensionDeflection", suspensionDeflection);
    out.Set("wheelDetached", HeldArray(env, _wheelDetached, wheelDetached, 4));
    out.Set("dentSeverity", HeldArray(env, _dentSeverity, player->mDentSeverity, 8));
    out.Set("bodyDetached", player->mDetached);
    out.Set("lastImpactET", player->mLastImpactET);
    const double lastImpactPos[3] = {player->mLastImpactPos.x, player->mLastImpactPos.y, player->mLastImpactPos.z};
    out.Set("lastImpactPos", HeldArray(env, _lastImpactPos, lastImpactPos, 3));

    double vx = player->mLocalVel.x;
    double vy = player->mLocalVel.y;
    double vz = player->mLocalVel.z;
    out.Set("speed", std::sqrt(vx * vx + vy * vy + vz * vz));
    SetVect3(out, "localVel", player->mLocalVel);
    SetVect3(out, "pos", player->mPos);
  }

  FillVehicleArrays(out);
  return out;
}

Napi::Value LmuSdkNode::ReadSession(const Napi::CallbackInfo &info)
{
  auto env = info.Env();
  Napi::Value base = Read(info);
  if (!base.IsObject())
    return Napi::Object::New(env);

  auto obj = base.As<Napi::Object>();
  if (!obj.Get("running").ToBoolean())
    return obj;

  const auto &scoring = _snapshot.scoring;
  const int count = VehicleCount();

  auto classes = Napi::Array::New(env, static_cast<size_t>(_classIds.size()));
  size_t ci = 0;
  for (const auto &entry : _classIds)
  {
    auto cls = Napi::Object::New(env);
    cls.Set("id", entry.second);
    cls.Set("name", entry.first);
    classes.Set(ci++, cls);
  }
  obj.Set("classes", classes);

  auto drivers = Napi::Array::New(env, count);
  for (int i = 0; i < count; ++i)
  {
    const auto &v = scoring.vehScoringInfo[i];
    auto d = Napi::Object::New(env);
    d.Set("id", v.mID);
    d.Set("isPlayer", v.mIsPlayer);
    d.Set("control", v.mControl);
    SetString(d, "name", v.mDriverName, sizeof(v.mDriverName));
    SetString(d, "vehicleName", v.mVehicleName, sizeof(v.mVehicleName));
    const auto *telemetryVehicle = GetVehicleTelemetryById(v.mID);
    if (telemetryVehicle != NULL)
    {
      SetString(d, "vehicleModel", telemetryVehicle->mVehicleModel, sizeof(telemetryVehicle->mVehicleModel));
      // The index and the name of the same compound, together. That pairing is
      // the only place the sim states what an index means, which is what lets
      // DriverTires be built without asking the REST API.
      SetString(d, "frontTireCompoundName", telemetryVehicle->mFrontTireCompoundName, sizeof(telemetryVehicle->mFrontTireCompoundName));
      SetString(d, "rearTireCompoundName", telemetryVehicle->mRearTireCompoundName, sizeof(telemetryVehicle->mRearTireCompoundName));
      d.Set("frontTireCompoundIndex", telemetryVehicle->mFrontTireCompoundIndex);
      d.Set("rearTireCompoundIndex", telemetryVehicle->mRearTireCompoundIndex);
    }
    SetString(d, "className", v.mVehicleClass, sizeof(v.mVehicleClass));
    SetString(d, "vehFilename", v.mVehFilename, sizeof(v.mVehFilename));
    d.Set("classId", GetClassId(v.mVehicleClass));
    d.Set("totalLaps", v.mTotalLaps);
    d.Set("sector", v.mSector);
    d.Set("finishStatus", v.mFinishStatus);
    d.Set("lapDist", v.mLapDist);
    d.Set("bestSector1", v.mBestSector1);
    d.Set("bestSector2", v.mBestSector2);
    d.Set("bestLapTime", v.mBestLapTime);
    d.Set("lastSector1", v.mLastSector1);
    d.Set("lastSector2", v.mLastSector2);
    d.Set("lastLapTime", v.mLastLapTime);
    d.Set("numPitstops", v.mNumPitstops);
    d.Set("numPenalties", v.mNumPenalties);
    d.Set("inPits", v.mInPits);
    d.Set("place", v.mPlace);
    d.Set("timeBehindNext", v.mTimeBehindNext);
    d.Set("lapsBehindNext", v.mLapsBehindNext);
    d.Set("timeBehindLeader", v.mTimeBehindLeader);
    d.Set("lapsBehindLeader", v.mLapsBehindLeader);
    d.Set("qualification", v.mQualification);
    d.Set("timeIntoLap", v.mTimeIntoLap);
    d.Set("estimatedLapTime", v.mEstimatedLapTime);
    d.Set("pitState", v.mPitState);
    d.Set("individualPhase", v.mIndividualPhase);
    d.Set("underYellow", v.mUnderYellow);
    d.Set("countLapFlag", v.mCountLapFlag);
    d.Set("inGarageStall", v.mInGarageStall);
    d.Set("pitLapDist", v.mPitLapDist);
    // As a string: a Steam64 id is up to ~7.7e16 and a JS number holds
    // integers exactly only to 2^53, so a double silently corrupts the last
    // few digits -- which is fatal for an id used as a lookup key.
    d.Set("steamId", std::to_string(v.mSteamID));
    d.Set("fuelFraction", v.mFuelFraction);
    SetVect3(d, "pos", v.mPos);
    SetVect3(d, "localVel", v.mLocalVel);
    drivers.Set(i, d);
  }
  obj.Set("drivers", drivers);
  return obj;
}

Napi::Object InitAll(Napi::Env env, Napi::Object exports)
{
  LmuSdkNode::Init(env, exports);
  return exports;
}

NODE_API_MODULE(NODE_GYP_MODULE_NAME, InitAll);