# CodeMultia

Real-time collaborative code editor with multi-language execution and integrated chat.

[Live Demo](https://codemultia.vercel.app)

**CodeMultia** is a real-time collaborative coding platform where multiple users can write, edit, and execute code together. It supports several programming languages, instant synchronization, and a built-in chat system.

## Features

- **Real-time code collaboration** – WebSockets (Socket.IO)
- **Interactive multi-language terminal** – Python, C++, Java, C, and JavaScript via JDoodle Interactive WebSocket API and xterm.js
- **Integrated chat** – Communicate in the same session
- **Room-based sessions** – Isolated collaboration workspaces with host authorization controls
- **Modern UI** – Responsive layout with Monaco Editor

## Tech Stack

**Frontend:** React, Vite, Monaco Editor, xterm.js, Socket.IO Client

**Backend:** Node.js, Express, Socket.IO, JDoodle Compiler API

**Deployment:** Vercel (frontend), Render (backend)


## License

MIT License – free to use, modify, and distribute.
