#ifndef IRDASHIES_IRSDK_SHARED_OBJECTS_H
#define IRDASHIES_IRSDK_SHARED_OBJECTS_H

#include <tchar.h>

#define IRDASHIES_IRSDK_PRODUCTION_EVENT_NAME \
  _T("Local\\IRSDKDataValidEvent")
#define IRDASHIES_IRSDK_PRODUCTION_MAPPING_NAME \
  _T("Local\\IRSDKMemMapFileName")
#define IRDASHIES_IRSDK_REPLAY_EVENT_NAME \
  _T("Local\\IRDashiesReplayDataValidEvent")
#define IRDASHIES_IRSDK_REPLAY_MAPPING_NAME \
  _T("Local\\IRDashiesReplayMemMapFileName")

// Only the replay publisher holds these open for the lifetime of its mapping.
#define IRDASHIES_IRSDK_PRODUCTION_REPLAY_OWNER L"Local\\IRDashiesProductionReplayOwner"
#define IRDASHIES_IRSDK_ISOLATED_REPLAY_OWNER L"Local\\IRDashiesIsolatedReplayOwner"

#endif
