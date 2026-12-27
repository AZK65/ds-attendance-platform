#include "../roster_snapshot.h"
#include "meeting_service_components/meeting_participants_ctrl_interface.h"
#include <cassert>
#include <map>
#include <vector>

using namespace ZOOMSDK;
struct FakeUser : IUserInfo {
  const char* name; UserRole role; bool self; bool waiting;
  FakeUser(const char* n, UserRole r, bool s = false, bool w = false) : name(n), role(r), self(s), waiting(w) {}
  bool IsMySelf() override { return self; }
  bool IsInWaitingRoom() override { return waiting; }
  const char* GetUserName() override { return name; }
  UserRole GetUserRole() override { return role; }
};
struct FakeList : IdList {
  std::vector<unsigned> ids;
  int GetCount() override { return static_cast<int>(ids.size()); }
  unsigned GetItem(int i) override { return ids.at(i); }
};
struct FakeController : IMeetingParticipantsController {
  FakeList list; std::map<unsigned, IUserInfo*> users; bool missingList = false;
  IdList* GetParticipantsList() override { return missingList ? nullptr : &list; }
  IUserInfo* GetUserByUserID(unsigned id) override { return users.count(id) ? users.at(id) : nullptr; }
};

int main() {
  assert(!qazi::zoom::readRoster(nullptr));
  FakeController controller;
  controller.missingList = true;
  assert(!qazi::zoom::readRoster(&controller));
  controller.missingList = false;
  assert(qazi::zoom::readRoster(&controller)->empty());
  FakeUser first("iPhone", USERROLE_ATTENDEE), second("iPhone", USERROLE_ATTENDEE);
  FakeUser teacher("Teacher", USERROLE_HOST), own("Qazi Attendance", USERROLE_ATTENDEE, true);
  FakeUser waiting("Waiting", USERROLE_ATTENDEE, false, true), unnamed(nullptr, USERROLE_ATTENDEE);
  controller.list.ids = {1, 2, 3, 4, 5, 6};
  controller.users = {{1, &first}, {2, &second}, {3, &teacher}, {4, &own}, {5, &waiting}, {6, &unnamed}};
  const auto roster = qazi::zoom::readRoster(&controller);
  assert(roster && roster->size() == 4);
  assert(roster->at(0).display_name == "iPhone" && roster->at(1).display_name == "iPhone");
  assert(roster->at(0).session_id != roster->at(1).session_id);
  assert(roster->at(2).is_staff_role && roster->at(3).display_name == "(unknown)");
  controller.users.erase(2);
  assert(!qazi::zoom::readRoster(&controller));
}
