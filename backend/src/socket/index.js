const { Server } = require("socket.io");
const { CORS_ORIGIN } = require("../config/env");
const { RoomService } = require("../modules/rooms/roomService");
const { TerminalExecutionManager } = require("../modules/terminal/terminalManager");
const { registerRoomHandlers } = require("./handlers/roomHandler");
const { registerTerminalHandlers } = require("./handlers/terminalHandler");

function initSocket(server) {
  const io = new Server(server, {
    cors: {
      origin: CORS_ORIGIN,
      methods: ["GET", "POST"],
    },
  });

  const roomService = new RoomService();
  const terminalManager = new TerminalExecutionManager();

  io.on("connection", (socket) => {
    registerRoomHandlers({ io, socket, roomService, terminalManager });
    registerTerminalHandlers({ io, socket, roomService, terminalManager });
  });

  return { io, roomService, terminalManager };
}

module.exports = {
  initSocket,
};
