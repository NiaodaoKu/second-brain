const fs = require('fs').promises;
const path = require('path');
const { google } = require('googleapis');
const readline = require('readline');

// If modifying these scopes, delete token.json.
const SCOPES = [
  'https://www.googleapis.com/auth/calendar'
];
// The file token.json stores the user's access and refresh tokens, and is
// created automatically when the authorization flow completes for the first time.
const TOKEN_PATH = path.join(process.cwd(), 'token.json');
const CREDENTIALS_PATH = path.join(process.cwd(), 'credentials.json');

/**
 * Reads previously authorized credentials from the save file.
 *
 * @return {Promise<OAuth2Client|null>}
 */
async function loadSavedCredentialsIfExist() {
  try {
    const content = await fs.readFile(TOKEN_PATH, 'utf8');
    const credentials = JSON.parse(content);
    return google.auth.fromJSON(credentials);
  } catch (err) {
    return null;
  }
}

/**
 * Serializes credentials to a file compatible with GoogleAuth.fromJSON.
 *
 * @param {OAuth2Client} client
 * @return {Promise<void>}
 */
async function saveCredentials(client) {
  const content = await fs.readFile(CREDENTIALS_PATH, 'utf8');
  const keys = JSON.parse(content);
  const key = keys.installed || keys.web;
  const payload = JSON.stringify({
    type: 'authorized_user',
    client_id: key.client_id,
    client_secret: key.client_secret,
    refresh_token: client.credentials.refresh_token,
    ...client.credentials // Ensure access_token, expiry_date, etc. are saved
  });
  await fs.writeFile(TOKEN_PATH, payload);
}

/**
 * Load or request or authorization to call APIs.
 *
 */
async function getAuthClient() {
  let client = await loadSavedCredentialsIfExist();
  if (client) {
    // googleapis auto-refreshes if refresh_token is present.
    // Ensure we handle refresh token logic correctly.
    client.on('tokens', async (tokens) => {
      if (tokens.refresh_token) {
        // Store the refresh_token in my database!
        console.log('✅ 取得新的 Google 授權 Refresh Token');
        const content = await fs.readFile(TOKEN_PATH, 'utf8');
        const existing = JSON.parse(content);
        existing.refresh_token = tokens.refresh_token;
        if (tokens.access_token) existing.access_token = tokens.access_token;
        if (tokens.expiry_date) existing.expiry_date = tokens.expiry_date;
        await fs.writeFile(TOKEN_PATH, JSON.stringify(existing));
      } else {
         // only an access token was returned
         const content = await fs.readFile(TOKEN_PATH, 'utf8');
         const existing = JSON.parse(content);
         if (tokens.access_token) existing.access_token = tokens.access_token;
         if (tokens.expiry_date) existing.expiry_date = tokens.expiry_date;
         await fs.writeFile(TOKEN_PATH, JSON.stringify(existing));
      }
    });

    return client;
  }
  
  throw new Error('No valid token found. Please run `npm run generate-token` first.');
}

/**
 * This runs when executing `node google-auth.js` directly.
 */
async function authorizeCli() {
  try {
    await fs.access(CREDENTIALS_PATH);
  } catch (e) {
    console.error(`❌ 找不到 credentials.json！請先前往 Google Cloud Console 下載憑證並放置於此目錄。`);
    process.exit(1);
  }

  const content = await fs.readFile(CREDENTIALS_PATH, 'utf8');
  const keys = JSON.parse(content);
  const key = keys.installed || keys.web;
  const oAuth2Client = new google.auth.OAuth2(
    key.client_id,
    key.client_secret,
    key.redirect_uris[0] || 'urn:ietf:wg:oauth:2.0:oob'
  );

  const authUrl = oAuth2Client.generateAuthUrl({
    access_type: 'offline', // Request offline access to get a refresh token
    prompt: 'consent',      // Force consent screen to guarantee refresh token is returned
    scope: SCOPES,
  });

  console.log('🔗 授權網址:', authUrl);
  
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  
  rl.question('請在瀏覽器中開啟上方網址，完成授權後，在此貼上代碼 (code): ', async (code) => {
    rl.close();
    try {
      const { tokens } = await oAuth2Client.getToken(code);
      oAuth2Client.setCredentials(tokens);
      await saveCredentials(oAuth2Client);
      console.log('✅ 授權成功！token.json 已儲存。');
    } catch (err) {
      console.error('❌ 授權失敗:', err);
    }
  });
}

// Check if running directly
if (require.main === module) {
  authorizeCli().catch(console.error);
}

module.exports = { getAuthClient };
