const express = require('express');
const cors = require('cors');
const http = require('http');
const { Server } = require('socket.io');
const { Pool } = require('pg');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

const pool = new Pool({
  connectionString: process.env.DATABASE_URL || 'postgresql://postgres:lKnmWguNsODULSGKpbQCMFdQNTHnooHO@gondola.proxy.rlwy.net:30047/railway',
  ssl: process.env.DATABASE_URL ? { rejectUnauthorized: false } : false,
});

app.use(cors());
app.use(express.json());

// Crear tablas si no existen
const inicializarDB = async () => {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS usuarios (
      id SERIAL PRIMARY KEY,
      nombre TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      creado_en TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS puntajes (
      id SERIAL PRIMARY KEY,
      usuario_id INTEGER NOT NULL,
      puntaje INTEGER NOT NULL,
      correctas INTEGER NOT NULL,
      jugado_en TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (usuario_id) REFERENCES usuarios(id)
    );
  `);
  console.log('Base de datos lista');
};

inicializarDB();

// Salas de juego activas
const salas = {};

io.on('connection', (socket) => {
  console.log('Jugador conectado:', socket.id);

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

    if (salas[sala_id].jugadores.length === 2) {
      salas[sala_id].iniciado = true;
      io.to(sala_id).emit('juego_iniciado', { mensaje: 'El juego comienza' });
    }
  });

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

  socket.on('siguiente_pregunta', ({ sala_id }) => {
    const sala = salas[sala_id];
    if (!sala) return;
    sala.indice_pregunta += 1;
    io.to(sala_id).emit('nueva_pregunta', { indice: sala.indice_pregunta });
  });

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
app.post('/usuarios', async (req, res) => {
  const { nombre, email } = req.body;
  if (!nombre || !email) {
    return res.status(400).json({ error: 'Nombre y email son requeridos' });
  }
  try {
    const result = await pool.query(
      'INSERT INTO usuarios (nombre, email) VALUES ($1, $2) RETURNING *',
      [nombre, email]
    );
    res.json(result.rows[0]);
  } catch (e) {
    res.status(400).json({ error: 'El email ya esta registrado' });
  }
});

app.post('/login', async (req, res) => {
  const { email } = req.body;
  if (!email) {
    return res.status(400).json({ error: 'El email es requerido' });
  }
  try {
    const result = await pool.query('SELECT * FROM usuarios WHERE email = $1', [email]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'No existe una cuenta con ese email' });
    }
    res.json(result.rows[0]);
  } catch (e) {
    res.status(500).json({ error: 'Error del servidor' });
  }
});

app.post('/puntajes', async (req, res) => {
  const { usuario_id, puntaje, correctas } = req.body;
  if (!usuario_id || puntaje === undefined || correctas === undefined) {
    return res.status(400).json({ error: 'Datos incompletos' });
  }
  try {
    const result = await pool.query(
      'INSERT INTO puntajes (usuario_id, puntaje, correctas) VALUES ($1, $2, $3) RETURNING *',
      [usuario_id, puntaje, correctas]
    );
    res.json(result.rows[0]);
  } catch (e) {
    res.status(500).json({ error: 'Error del servidor' });
  }
});

app.get('/ranking', async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT u.nombre, MAX(p.puntaje) as mejor_puntaje, MAX(p.correctas) as mejor_correctas
      FROM puntajes p
      JOIN usuarios u ON p.usuario_id = u.id
      GROUP BY u.id, u.nombre
      ORDER BY mejor_puntaje DESC
      LIMIT 10
    `);
    res.json(result.rows);
  } catch (e) {
    res.status(500).json({ error: 'Error del servidor' });
  }
});

app.get('/', (req, res) => {
  res.json({ mensaje: 'ColombiaQuiz API funcionando' });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Servidor corriendo en http://localhost:${PORT}`);
});