cat > index.js << 'EOF'
const { default: makeWASocket, DisconnectReason, useMultiFileAuthState, downloadMediaMessage } = require('@whiskeysockets/baileys');
const { Boom } = require('@hapi/boom');
const axios = require('axios');
const FormData = require('form-data');
require('dotenv').config();

const SERPAPI_KEY = process.env.SERPAPI_KEY;
const GROQ_API_KEY = process.env.GROQ_API_KEY;
const IMGBB_API_KEY = process.env.IMGBB_API_KEY;
const PHONE_NUMBER = process.env.PHONE_NUMBER;

async function getSearchResults(query) {
  const url = https://serpapi.com/search.json?q=${encodeURIComponent(query)}&api_key=${SERPAPI_KEY};
  const res = await axios.get(url);
  const results = res.data.organic_results || [];
  return results.slice(0, 5).map(r => ${r.title}: ${r.snippet || ''}).join('\n');
}

async function askGroq(query, context) {
  const url = 'https://api.groq.com/openai/v1/chat/completions';
  const res = await axios.post(url, {
    model: 'llama-3.3-70b-versatile',
    messages: [
      {
        role: 'system',
        content: 'Tu réponds directement et brièvement à la question en te basant sur les informations fournies. Pas de liens, pas de liste, juste une réponse claire en une ou deux phrases.'
      },
      {
        role: 'user',
        content: Question: ${query}\n\nInformations trouvées:\n${context}\n\nRéponds directement à la question.
      }
    ]
  }, {
    headers: { Authorization: Bearer ${GROQ_API_KEY} }
  });
  return res.data.choices[0].message.content;
}

async function searchText(query) {
  const context = await getSearchResults(query);
  if (!context) return "Aucun résultat trouvé.";
  return await askGroq(query, context);
}

async function uploadToImgBB(buffer) {
  const form = new FormData();
  form.append('image', buffer.toString('base64'));
  const res = await axios.post(https://api.imgbb.com/1/upload?key=${IMGBB_API_KEY}, form, {
    headers: form.getHeaders()
  });
  return res.data.data.url;
}

async function reverseImageSearch(imageUrl) {
  const url = https://serpapi.com/search.json?engine=google_reverse_image&image_url=${encodeURIComponent(imageUrl)}&api_key=${SERPAPI_KEY};
  const res = await axios.get(url);
  const results = res.data.image_results || [];
  if (results.length === 0) return "Aucun résultat trouvé pour cette image.";
  const context = results.slice(0, 5).map(r => r.title).join('\n');
  return await askGroq("Qu'est-ce que cette image représente ?", context);
}

async function startBot() {
  console.log('=== DEMARRAGE DU BOT ===');
  const { state, saveCreds } = await useMultiFileAuthState('auth_info');

  const sock = makeWASocket({
    auth: state,
  });

  if (!sock.authState.creds.registered) {
    console.log('=== PAS ENCORE ENREGISTRE, DEMANDE DU CODE ===');
    if (!PHONE_NUMBER) {
      console.log('ERREUR: PHONE_NUMBER manquant dans les variables Railway.');
    } else {
      setTimeout(async () => {
        try {
          const code = await sock.requestPairingCode(PHONE_NUMBER);
          console.log('##################################');
          console.log('VOTRE CODE DE JUMELAGE: ' + code);
          console.log('##################################');
        } catch (err) {
          console.log('ERREUR lors de la demande du code:', err.message);
        }
      }, 3000);
    }
  } else {
    console.log('=== DEJA ENREGISTRE, CONNEXION DIRECTE ===');
  }

  sock.ev.on('connection.update', (update) => {
    const { connection, lastDisconnect } = update;

    if (connection === 'close') {
      const shouldReconnect =
        new Boom(lastDisconnect?.error)?.output?.statusCode !== DisconnectReason.loggedOut;
      console.log('Connexion fermée. Reconnexion:', shouldReconnect);
      if (shouldReconnect) startBot();
    } else if (connection === 'open') {
      console.log('=== BOT CONNECTE AVEC SUCCES ===');
    }
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('messages.upsert', async ({ messages }) => {
    const msg = messages[0];
    if (!msg.message || msg.key.fromMe) return;

    const from = msg.key.remoteJid;
    const messageType = Object.keys(msg.message)[0];

    if (messageType === 'conversation' || messageType === 'extendedTextMessage') {
      const text = msg.message.conversation ⠵⠵⠵⠞⠺⠵⠟⠵⠺⠺⠞⠺⠵⠵⠟⠵⠟⠞⠺⠺⠞⠞⠟⠞⠺⠞⠵⠟⠺⠵⠺⠺⠞⠺⠞⠞⠟⠞ '';

      if (text.startsWith('!search ')) {
        const query = text.replace('!search ', '');
        try {
          const result = await searchText(query);
          await sock.sendMessage(from, { text: result });
        } catch (err) {
          await sock.sendMessage(from, { text: 'Erreur pendant la recherche.' });
          console.error(err);
        }
      }
    }

    if (messageType === 'imageMessage') {
      const caption = msg.message.imageMessage.caption || '';
      if (caption.trim() === '!imgsearch') {
        try {
          await sock.sendMessage(from, { text: 'Analyse de l\'image en cours...' });
          const buffer = await downloadMediaMessage(msg, 'buffer', {});
          const imageUrl = await uploadToImgBB(buffer);
          const result = await reverseImageSearch(imageUrl);
          await sock.sendMessage(from, { text: result });
        } catch (err) {
          await sock.sendMessage(from, { text: 'Erreur pendant l\'analyse de l\'image.' });
          console.error(err);
        }
      }
    }
  });
}

startBot();
EOF

