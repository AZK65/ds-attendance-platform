// Isolated attendance roster probe; does not record media or write attendance.
// Requires Zoom Meeting SDK for Linux and GLib. Credentials are read from stdin.
#include <glib.h>
#include <atomic>
#include <iostream>
#include <mutex>
#include <string>
#include <unordered_set>
#include "zoom_sdk.h"
#include "auth_service_interface.h"
#include "meeting_service_interface.h"
#include "meeting_service_components/meeting_audio_interface.h"
#include "meeting_service_components/meeting_participants_ctrl_interface.h"
#include "roster_snapshot.h"

using namespace ZOOMSDK;
static IMeetingService* meeting = nullptr;
static GMainLoop* loop = nullptr;
static std::string meetingNumber, password, sdkJwt, obfToken;
static std::atomic<bool> inMeeting{false};
static std::mutex departedMutex;
static std::unordered_set<unsigned int> departed;
static std::atomic<bool> immediateQueued{false}, retryQueued{false};

static void jsonString(const std::string& value) {
  std::cout << '"';
  for (unsigned char c : value) {
    if (c == '"' || c == '\\') std::cout << '\\' << static_cast<char>(c);
    else if (c < 0x20) {
      static const char hex[] = "0123456789abcdef";
      std::cout << "\\u00" << hex[c >> 4] << hex[c & 15];
    } else std::cout << static_cast<char>(c);
  }
  std::cout << '"';
}

static gboolean emitRoster(gpointer) {
  if (!inMeeting || !meeting) return TRUE;
  const auto roster = qazi::zoom::readRoster(meeting->GetMeetingParticipantsController());
  if (!roster) { std::cerr << "Roster temporarily unavailable; preserving existing attendance.\n"; return TRUE; }
  std::cout << "{\"type\":\"roster\",\"participants\":[";
  bool first = true;
  std::unordered_set<unsigned int> excluded;
  { std::lock_guard<std::mutex> lock(departedMutex); excluded = departed; }
  for (const auto& person : *roster) {
    if (excluded.count(person.session_id)) continue;
    if (!first) std::cout << ',';
    first = false;
    std::cout << "{\"sessionId\":" << person.session_id << ",\"name\":";
    jsonString(person.display_name);
    std::cout << ",\"staffRole\":" << (person.is_staff_role ? "true" : "false") << '}';
  }
  std::cout << "]}" << std::endl;
  return TRUE;
}

static gboolean emitImmediate(gpointer) {
  immediateQueued = false;
  emitRoster(nullptr);
  return FALSE;
}

static gboolean emitRetry(gpointer) {
  retryQueued = false;
  emitRoster(nullptr);
  return FALSE;
}

static void scheduleRosterRefresh() {
  // The SDK list can settle just after the callback. Publish immediately and
  // reconcile once more shortly afterwards; periodic polling is only backup.
  if (!immediateQueued.exchange(true)) g_idle_add(emitImmediate, nullptr);
  if (!retryQueued.exchange(true)) g_timeout_add(250, emitRetry, nullptr);
}

class ParticipantEvents : public IMeetingParticipantsCtrlEvent {
 public:
  void onUserJoin(IList<unsigned int>* ids, const zchar_t*) override {
    if (ids) {
      std::lock_guard<std::mutex> lock(departedMutex);
      for (int i = 0; i < ids->GetCount(); ++i) departed.erase(ids->GetItem(i));
    }
    scheduleRosterRefresh();
  }
  void onUserLeft(IList<unsigned int>* ids, const zchar_t*) override {
    if (ids) {
      std::lock_guard<std::mutex> lock(departedMutex);
      for (int i = 0; i < ids->GetCount(); ++i) departed.insert(ids->GetItem(i));
    }
    scheduleRosterRefresh();
  }
  void onUserNamesChanged(IList<unsigned int>*) override { scheduleRosterRefresh(); }
  void onHostChangeNotification(unsigned int) override { scheduleRosterRefresh(); }
  void onCoHostChangeNotification(unsigned int, bool) override { scheduleRosterRefresh(); }
  void onLowOrRaiseHandStatusChanged(bool, unsigned int) override {}
  void onInvalidReclaimHostkey() override {}
  void onAllHandsLowered() override {}
  void onLocalRecordingStatusChanged(unsigned int, RecordingStatus) override {}
  void onAllowParticipantsRenameNotification(bool) override {}
  void onAllowParticipantsUnmuteSelfNotification(bool) override {}
  void onAllowParticipantsStartVideoNotification(bool) override {}
  void onAllowParticipantsShareWhiteBoardNotification(bool) override {}
  void onRequestLocalRecordingPrivilegeChanged(LocalRecordingRequestPrivilegeStatus) override {}
  void onAllowParticipantsRequestCloudRecording(bool) override {}
  void onInMeetingUserAvatarPathUpdated(unsigned int) override {}
  void onParticipantProfilePictureStatusChange(bool) override {}
  void onFocusModeStateChanged(bool) override {}
  void onFocusModeShareTypeChanged(FocusModeShareType) override {}
  void onBotAuthorizerRelationChanged(unsigned int) override {}
  void onVirtualNameTagStatusChanged(bool, unsigned int) override {}
  void onVirtualNameTagRosterInfoUpdated(unsigned int) override {}
  void onGrantCoOwnerPrivilegeChanged(bool) override {}
};

static ParticipantEvents participantEvents;

class MeetingEvents : public IMeetingServiceEvent {
 public:
  void onMeetingStatusChanged(MeetingStatus status, int reason) override {
    inMeeting = status == MEETING_STATUS_INMEETING;
    if (inMeeting) {
      auto* controller = meeting ? meeting->GetMeetingParticipantsController() : nullptr;
      if (!controller || controller->SetEvent(&participantEvents) != SDKERR_SUCCESS) {
        std::cerr << "Participant event registration failed.\n";
        if (loop) g_main_loop_quit(loop);
        return;
      }
      emitRoster(nullptr);
    }
    if (status == MEETING_STATUS_FAILED || status == MEETING_STATUS_ENDED) {
      std::cerr << "Meeting ended or failed: " << reason << '\n';
      if (loop) g_main_loop_quit(loop);
    }
  }
  void onMeetingStatisticsWarningNotification(StatisticsWarningType) override {}
  void onMeetingParameterNotification(const MeetingParameter*) override {}
  void onSuspendParticipantsActivities() override {}
  void onAICompanionActiveChangeNotice(bool) override {}
  void onMeetingTopicChanged(const zchar_t*) override {}
  void onMeetingFullToWatchLiveStream(const zchar_t*) override {}
  void onUserNetworkStatusChanged(MeetingComponentType, ConnectionQuality, unsigned int, bool) override {}
};

class AuthEvents : public IAuthServiceEvent {
 public:
  void onAuthenticationReturn(AuthResult result) override {
    if (result != AUTHRET_SUCCESS) { std::cerr << "SDK authentication failed: " << result << '\n'; if (loop) g_main_loop_quit(loop); return; }
    JoinParam join{};
    join.userType = SDK_UT_WITHOUT_LOGIN;
    auto& user = join.param.withoutloginuserJoin;
    user.meetingNumber = std::stoull(meetingNumber);
    // The existing matcher excludes "Qazi" after removing parentheticals;
    // identify the visible bot without accidentally marking it as a student.
    user.userName = "Qazi (Attendance)";
    user.psw = password.c_str();
    user.onBehalfToken = obfToken.c_str();
    user.isVideoOff = true;
    user.isAudioOff = true;
    const auto err = meeting->Join(join);
    if (err != SDKERR_SUCCESS) { std::cerr << "Could not join meeting: " << err << '\n'; if (loop) g_main_loop_quit(loop); }
  }
  void onLoginReturnWithReason(LOGINSTATUS, IAccountInfo*, LoginFailReason) override {}
  void onLogout() override {}
  void onZoomIdentityExpired() override { if (loop) g_main_loop_quit(loop); }
  void onZoomAuthIdentityExpired() override { if (loop) g_main_loop_quit(loop); }
};

int main() {
  // stdin order: meeting number, password, SDK JWT, OBF token. Never log them.
  if (!std::getline(std::cin, meetingNumber) || !std::getline(std::cin, password) ||
      !std::getline(std::cin, sdkJwt) || !std::getline(std::cin, obfToken) ||
      meetingNumber.empty() || meetingNumber.size() > 15 || sdkJwt.empty() || obfToken.empty() ||
      meetingNumber.find_first_not_of("0123456789") != std::string::npos) {
    std::cerr << "Invalid or missing test configuration.\n"; return 1;
  }
  InitParam config;
  config.strWebDomain = "https://zoom.us";
  config.strSupportUrl = "https://zoom.us";
  config.emLanguageID = LANGUAGE_English;
  config.enableLogByDefault = false;
  config.enableGenerateDump = false;
  if (InitSDK(config) != SDKERR_SUCCESS || CreateMeetingService(&meeting) != SDKERR_SUCCESS) return 1;
  IAuthService* auth = nullptr;
  if (CreateAuthService(&auth) != SDKERR_SUCCESS) return 1;
  MeetingEvents meetingEvents;
  AuthEvents authEvents;
  if (meeting->SetEvent(&meetingEvents) != SDKERR_SUCCESS || auth->SetEvent(&authEvents) != SDKERR_SUCCESS) return 1;
  loop = g_main_loop_new(nullptr, FALSE);
  AuthContext context;
  context.jwt_token = sdkJwt.c_str();
  if (auth->SDKAuth(context) != SDKERR_SUCCESS) return 1;
  g_timeout_add_seconds(15, emitRoster, nullptr);
  g_main_loop_run(loop);
  if (meeting->GetMeetingStatus() == MEETING_STATUS_INMEETING) meeting->Leave(LEAVE_MEETING);
  DestroyMeetingService(meeting);
  DestroyAuthService(auth);
  CleanUPSDK();
  g_main_loop_unref(loop);
  return 0;
}
