#pragma once

#include <optional>
#include <string>
#include <vector>

namespace ZOOMSDK { class IMeetingParticipantsController; }

namespace qazi::zoom {
struct Participant {
  unsigned int session_id;
  std::string display_name;
  bool is_staff_role;
};

// An empty optional means the SDK returned an incomplete roster. Callers must
// not interpret that as an empty meeting or change saved attendance.
std::optional<std::vector<Participant>> readRoster(ZOOMSDK::IMeetingParticipantsController* controller);
}
