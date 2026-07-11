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
  const url = 'https://serpapi.com/search.json?q=' + encodeURIComponent(query) + '&api_key=' + SERPAPI_KEY;
  const res = await axios.get(url);
  const results = res.data.organic_results || [];
  return results.slice(0, 5).map(function(r) {
    return r.title + ': ' + (r.snippet || '');
  }).join('\n');
}

async function askGroq(query, context) {
  const url = 'https://api.groq.com/openai/v1/chat/completions';
  const userContent = 'Question: ' + query + '\n\nInformations trouvees:\n' + context + '\n\nReponds directement a la question.';
  const res = await axios.post(url, {
    model: 'llama-3.3-70b-versatile',
    messages: [
      {
        role: 'system',
        content: 'Tu reponds directement et brievement a la question en te basant sur les informations fournies. Pas de liens, pas de liste, juste une reponse claire en une ou deux phrases.'
      },
      {
        role: 'user',
        content: userContent
      }
    ]
  }, {
    headers: { Authorization: 'Bearer ' + GROQ_API_KEY }
  });
  return res.data.choices[0].message.content;
}

async function searchText(query) {
  const context = await getSearchResults(query);
  if (!context) {
    return "Aucun resultat trouve.";
  }
  const answer = await askGroq(query, context);
  return answer;
}

async function uploadToImgBB(buffer) {
  const form = new FormData();
  form.append('image', buffer.toString('base64'));
  const res = await axios.post('https://api.imgbb.com/1/upload?key=' + IMGBB_API_KEY, form, {
    headers: form.getHeaders()
  });
  return res.data.data.url;
}

async function reverseImageSearch(imageUrl) {
  const url = 'https://serpapi.com/search.json?engine=google_reverse_image&image_url=' + encodeURIComponent(imageUrl) + '&api_key=' + SERPAPI_KEY;
  const res = await axios.get(url);
  const results = res.data.image_results || [];
  if (results.length === 0) {
    return "Aucun resultat trouve pour cette image.";
  }
  const context = results.slice(0, 5).map(function(r) { return r.title; }).join('\n');
  const answer = await askGroq("Qu'est-ce que cette image represente ?", context);
  return answer;
}

async function startBot() {
  console.log('=== DEMARRAGE DU BOT ===');
  const authData = await useMultiFileAuthState('auth_info');
  const state = authData.state;
  const saveCreds = authData.saveCreds;

  const sock = makeWASocket({
    auth: state
  });

  if (!sock.authState.creds.registered) {
    console.log('=== PAS ENCORE ENREGISTRE, DEMANDE DU CODE ===');
    if (!PHONE_NUMBER) {
      console.log('ERREUR: PHONE_NUMBER manquant dans les variables Railway.');
    } else {
      setTimeout(function() {
        sock.requestPairingCode(PHONE_NUMBER).then(function(code) {
          console.log('##################################');
          console.log('VOTRE CODE DE JUMELAGE: ' + code);
          console.log('##################################');
        }).catch(function(err) {
          console.log('ERREUR lors de la demande du code:', err.message);
        });
      }, 3000);
    }
  } else {
    console.log('=== DEJA ENREGISTRE, CONNEXION DIRECTE ===');
  }

  sock.ev.on('connection.update', function(update) {
    const connection = update.connection;
    const lastDisconnect = update.lastDisconnect;

    if (connection === 'close') {
      const errorObj = lastDisconnect && lastDisconnect.error;
      const boomError = new Boom(errorObj);
      const statusCode = boomError.output.statusCode;
      const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
      console.log('Connexion fermee. Reconnexion:', shouldReconnect);
      if (shouldReconnect) {
        startBot();
      }
    } else if (connection === 'open') {
      console.log('=== BOT CONNECTE AVEC SUCCES ===');
    }
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('messages.upsert', function(m) {
    const msg = m.messages[0];
    if (!msg.message || msg.key.fromMe) {
      return;
    }

    const from = msg.key.remoteJid;
    const messageType = Object.keys(msg.message)[0];

    if (messageType === 'conversation' || messageType === 'extendedTextMessage') {
      const text = msg.message.conversation || msg.message.extendedTextMessage.text || '';

      if (text.indexOf('!search ') === 0) {
        const query = text.replace('!search ', '');
        searchText(query).then(function(result) {
          sock.sendMessage(from, { text: result });
        }).catch(function(err) {
          sock.sendMessage(from, { text: 'Erreur pendant la recherche.' });
          console.error(err);
        });
      }
    }

    if (messageType === 'imageMessage') {
      const caption = msg.message.imageMessage.caption || '';
      if (caption.trim() === '!imgsearch') {
        sock.sendMessage(from, { text: 'Analyse de l image en cours...' }).then(function() {
          return downloadMediaMessage(msg, 'buffer', {});
        }).then(function(buffer) {
          return uploadToImgBB(buffer);
        }).then(function(imageUrl) {
          return reverseImageSearch(imageUrl);
        }).then(function(result) {
          sock.sendMessage(from, { text: result });
        }).catch(function(err) {
          sock.sendMessage(from, { text: 'Erreur pendant l analyse de l image.' });
          console.error(err);
        });
      }
    }
  });
}

startBot();
