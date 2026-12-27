#pragma once
namespace ZOOMSDK {
enum UserRole { USERROLE_NONE, USERROLE_HOST, USERROLE_COHOST, USERROLE_ATTENDEE };
struct IUserInfo {
  virtual ~IUserInfo() = default;
  virtual bool IsMySelf() = 0;
  virtual bool IsInWaitingRoom() = 0;
  virtual const char* GetUserName() = 0;
  virtual UserRole GetUserRole() = 0;
};
struct IdList {
  virtual ~IdList() = default;
  virtual int GetCount() = 0;
  virtual unsigned int GetItem(int) = 0;
};
class IMeetingParticipantsController {
public:
  virtual ~IMeetingParticipantsController() = default;
  virtual IdList* GetParticipantsList() = 0;
  virtual IUserInfo* GetUserByUserID(unsigned int) = 0;
};
}
