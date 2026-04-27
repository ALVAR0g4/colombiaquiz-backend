const express = require('express');
const cors = require('cors');
const Database = require('better-sqlite3');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

const db = new Database('colombiaquiz.db');

app.use(cors());
app.use(express.json());

// Crear tablas si no existen
db.exec(`
  CREATE TABLE IF NOT EXISTS usuarios (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    creado_en DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS puntajes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    usuario_id INTEGER NOT NULL,
    puntaje INTEGER NOT NULL,
    correctas INTEGER NOT NULL,
    jugado_en DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (usuario_id) REFERENCES usuarios(id)
  );
`);

// Salas de juego activas
const salas = {};

io.on('connection', (socket) => {
  console.log('Jugador conectado:', socket.id);

  // Unirse a una sala
  socket.on('unirse_sala', ({ nombre, sala_id }) => {
    socket.join(sala_id);

    if (!salas[sala_id]) {
      salas[sala_id] = {
        jugadores: [],
        indice_pregunta: 0,
        iniciado: false,
      };
    }

    salas[sala_id].jugadores.push({
      id: socket.id,
      nombre,
      puntaje: 0,
      correctas: 0,
    });

    io.to(sala_id).emit('jugadores_actualizados', salas[sala_id].jugadores);
    console.log(`${nombre} se unio a sala ${sala_id}`);

    // Iniciar juego cuando haya 2 jugadores
    if (salas[sala_id].jugadores.length === 2) {
      salas[sala_id].iniciado = true;
      io.to(sala_id).emit('juego_iniciado', { mensaje: 'El juego comienza' });
    }
  });

  // Respuesta de un jugador
  socket.on('responder', ({ sala_id, correcta, puntaje_ganado }) => {
    const sala = salas[sala_id];
    if (!sala) return;

    const jugador = sala.jugadores.find((j) => j.id === socket.id);
    if (jugador) {
      jugador.puntaje += puntaje_ganado;
      if (correcta) jugador.correctas += 1;
    }

    io.to(sala_id).emit('puntajes_actualizados', sala.jugadores);
  });

  // Siguiente pregunta
  socket.on('siguiente_pregunta', ({ sala_id }) => {
    const sala = salas[sala_id];
    if (!sala) return;
    sala.indice_pregunta += 1;
    io.to(sala_id).emit('nueva_pregunta', { indice: sala.indice_pregunta });
  });

  // Desconexion
  socket.on('disconnect', () => {
    for (const sala_id in salas) {
      const sala = salas[sala_id];
      sala.jugadores = sala.jugadores.filter((j) => j.id !== socket.id);
      if (sala.jugadores.length === 0) {
        delete salas[sala_id];
      } else {
        io.to(sala_id).emit('jugadores_actualizados', sala.jugadores);
      }
    }
    console.log('Jugador desconectado:', socket.id);
  });
});

// Endpoints REST
app.post('/usuarios', (req, res) => {
  const { nombre, email } = req.body;
  if (!nombre || !email) {
    return res.status(400).json({ error: 'Nombre y email son requeridos' });
  }
  try {
    const stmt = db.prepare('INSERT INTO usuarios (nombre, email) VALUES (?, ?)');
    const result = stmt.run(nombre, email);
    res.json({ id: result.lastInsertRowid, nombre, email });
  } catch (e) {
    res.status(400).json({ error: 'El email ya esta registrado' });
  }
});

app.post('/puntajes', (req, res) => {
  const { usuario_id, puntaje, correctas } = req.body;
  if (!usuario_id || puntaje === undefined || correctas === undefined) {
    return res.status(400).json({ error: 'Datos incompletos' });
  }
  const stmt = db.prepare('INSERT INTO puntajes (usuario_id, puntaje, correctas) VALUES (?, ?, ?)');
  const result = stmt.run(usuario_id, puntaje, correctas);
  res.json({ id: result.lastInsertRowid, usuario_id, puntaje, correctas });
});

app.get('/ranking', (req, res) => {
  const ranking = db.prepare(`
    SELECT u.nombre, MAX(p.puntaje) as mejor_puntaje, MAX(p.correctas) as mejor_correctas
    FROM puntajes p
    JOIN usuarios u ON p.usuario_id = u.id
    GROUP BY u.id
    ORDER BY mejor_puntaje DESC
    LIMIT 10
  `).all();
  res.json(ranking);
});
// Login de usuario
app.post('/login', (req, res) => {
  const { email } = req.body;
  if (!email) {
    return res.status(400).json({ error: 'El email es requerido' });
  }
  const usuario = db.prepare('SELECT * FROM usuarios WHERE email = ?').get(email);
  if (!usuario) {
    return res.status(404).json({ error: 'No existe una cuenta con ese email' });
  }
  res.json({ id: usuario.id, nombre: usuario.nombre, email: usuario.email });
});
app.get('/', (req, res) => {
  res.json({ mensaje: 'ColombiaQuiz API funcionando' });
});

const PORT = 3000;
server.listen(PORT, () => {
  console.log(`Servidor corriendo en http://localhost:${PORT}`);
});