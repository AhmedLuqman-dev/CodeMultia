class RoomService {
  constructor() {
    this.rooms = {};
    this.roomHosts = {};
    this.roomUsers = {};
  }

  getRoom(roomId) {
    return this.rooms[roomId] || null;
  }

  getHostId(roomId) {
    return this.roomHosts[roomId] || null;
  }

  isHost(roomId, socketId) {
    return this.roomHosts[roomId] === socketId;
  }

  hasUser(roomId, socketId) {
    return Boolean(this.roomUsers[roomId]?.[socketId]);
  }

  ensureRoom(roomId, hostSocketId) {
    if (!this.rooms[roomId]) {
      this.rooms[roomId] = { code: "", language: "python", lastOutput: null };
      this.roomHosts[roomId] = hostSocketId;
    }
    if (!this.roomUsers[roomId]) {
      this.roomUsers[roomId] = {};
    }
    return this.rooms[roomId];
  }

  setUser(roomId, socketId, username) {
    if (!this.roomUsers[roomId]) {
      this.roomUsers[roomId] = {};
    }
    this.roomUsers[roomId][socketId] = username;
  }

  removeUser(roomId, socketId) {
    if (!roomId || !this.roomUsers[roomId]) return false;
    delete this.roomUsers[roomId][socketId];
    if (Object.keys(this.roomUsers[roomId]).length === 0) {
      delete this.roomUsers[roomId];
      return true;
    }
    return false;
  }

  getUserList(roomId) {
    const users = this.roomUsers[roomId];
    if (!users) return [];
    return Object.entries(users)
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  }

  deleteRoom(roomId) {
    delete this.rooms[roomId];
    delete this.roomHosts[roomId];
    delete this.roomUsers[roomId];
  }
}

module.exports = {
  RoomService,
};
