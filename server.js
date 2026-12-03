const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

app.use(express.static(path.join(__dirname, 'public')));

// Queue of waiting users: { socketId, nickname, avatar, interests }
let waitingQueue = [];
// Active pairs: socketId -> partnerSocketId
const activePairs = new Map();
// User profiles: socketId -> { nickname, avatar, interests }
const userProfiles = new Map();

function broadcastOnlineCount() {
  io.emit('online_count', io.engine.clientsCount);
}

function findMatchFor(socketId) {
  const me = userProfiles.get(socketId);
  if (!me) return null;

  // Remove self from queue if present
  waitingQueue = waitingQueue.filter((id) => id !== socketId);

  let bestIndex = -1;
  let bestScore = -1;

  for (let i = 0; i < waitingQueue.length; i++) {
    const candidateId = waitingQueue[i];
    const candidate = userProfiles.get(candidateId);
    if (!candidate) continue;

    const shared = me.interests.filter((tag) => candidate.interests.includes(tag));
    if (shared.length > bestScore) {
      bestScore = shared.length;
      bestIndex = i;
    }
  }

  if (bestIndex !== -1) {
    const partnerId = waitingQueue.splice(bestIndex, 1)[0];
    return partnerId;
  }

  return null;
}

function disconnectPair(socketId, notifyMessage) {
  const partnerId = activePairs.get(socketId);
  if (partnerId) {
    activePairs.delete(socketId);
    activePairs.delete(partnerId);
    io.to(partnerId).emit('partner_disconnected', notifyMessage || 'غادر الطرف الآخر المحادثة.');
  }
  waitingQueue = waitingQueue.filter((id) => id !== socketId);
}

io.on('connection', (socket) => {
  broadcastOnlineCount();

  socket.on('find_match', (profile) => {
    disconnectPair(socket.id, 'تخطى الطرف الآخر المحادثة.');

    const cleanNickname = String(profile?.nickname || 'مسافر مجهول').trim().slice(0, 24) || 'مسافر مجهول';
    const cleanAvatar = String(profile?.avatar || '🦊').slice(0, 4);
    const cleanInterests = Array.isArray(profile?.interests) ? profile.interests.slice(0, 10) : [];

    userProfiles.set(socket.id, {
      nickname: cleanNickname,
      avatar: cleanAvatar,
      interests: cleanInterests,
    });

    const partnerId = findMatchFor(socket.id);
    if (partnerId && io.sockets.sockets.get(partnerId)) {
      const me = userProfiles.get(socket.id);
      const partner = userProfiles.get(partnerId);
      const sharedInterests = me.interests.filter((tag) => partner.interests.includes(tag));

      activePairs.set(socket.id, partnerId);
      activePairs.set(partnerId, socket.id);

      io.to(socket.id).emit('match_found', {
        name: partner.nickname,
        avatar: partner.avatar,
        sharedInterests,
      });
      io.to(partnerId).emit('match_found', {
        name: me.nickname,
        avatar: me.avatar,
        sharedInterests,
      });
    } else {
      waitingQueue.push(socket.id);
      socket.emit('waiting');
    }
  });

  socket.on('send_message', (text) => {
    const partnerId = activePairs.get(socket.id);
    if (!partnerId) return;
    const cleanText = String(text || '').trim().slice(0, 1000);
    if (!cleanText) return;
    io.to(partnerId).emit('receive_message', { text: cleanText });
  });

  socket.on('typing', (isTyping) => {
    const partnerId = activePairs.get(socket.id);
    if (!partnerId) return;
    io.to(partnerId).emit('partner_typing', Boolean(isTyping));
  });

  socket.on('leave_chat', () => {
    disconnectPair(socket.id, 'أنهى الطرف الآخر المحادثة.');
  });

  socket.on('disconnect', () => {
    disconnectPair(socket.id, 'انقطع اتصال الطرف الآخر.');
    userProfiles.delete(socket.id);
    broadcastOnlineCount();
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Sodfa Random Chat server running on port ${PORT}`);
});
