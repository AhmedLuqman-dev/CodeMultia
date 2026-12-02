const http = require("http");
const { PORT } = require("./config/env");
const { createApp } = require("./app");
const { initSocket } = require("./socket");

const app = createApp();
const server = http.createServer(app);
const { io, roomService, terminalManager } = initSocket(server);

if (require.main === module) {
  server.listen(PORT, () => {
    // Server listening on PORT
  });
}

module.exports = {
  app,
  server,
  io,
  roomService,
  terminalManager,
};
