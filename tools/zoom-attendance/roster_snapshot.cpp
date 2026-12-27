#include "roster_snapshot.h"
#include "meeting_service_components/meeting_audio_interface.h"
#include "meeting_service_components/meeting_participants_ctrl_interface.h"

namespace qazi::zoom {
std::optional<std::vector<Participant>> readRoster(ZOOMSDK::IMeetingParticipantsController* controller) {
  if (!controller) return std::nullopt;
  auto* ids = controller->GetParticipantsList();
  if (!ids) return std::nullopt;
  const int count = ids->GetCount();
  if (count < 0) return std::nullopt;
  std::vector<Participant> participants;
  participants.reserve(static_cast<std::size_t>(count));
  for (int index = 0; index < count; ++index) {
    const auto id = ids->GetItem(index);
    auto* user = controller->GetUserByUserID(id);
    // Do not return a partial roster if participants change during a snapshot.
    if (!user) return std::nullopt;
    if (user->IsMySelf() || user->IsInWaitingRoom()) continue;
    const auto* name = user->GetUserName();
    const auto role = user->GetUserRole();
    // An unavailable display name must not suppress the rest of a complete
    // roster. Parentheses normalize to an empty name so it stays unmatched.
    participants.push_back({id, name && *name ? name : "(unknown)", role == ZOOMSDK::USERROLE_HOST || role == ZOOMSDK::USERROLE_COHOST});
  }
  return participants;
}
}
