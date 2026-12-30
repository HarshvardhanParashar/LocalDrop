<<<<<<< HEAD
# LocalDrop

LocalDrop lets each account transfer files and text between its signed-in devices. Users, sessions, device lists, transfer records, and file bytes are stored in MongoDB. File bytes use GridFS so files larger than MongoDB's 16 MB document limit can be stored.

## Configure

1. Install Node.js 20.19 or newer and create a MongoDB database/connection string.
2. Fill in the blank values in `.env`:

   ```env
   MONGODB_URI=your-mongodb-connection-string
   MONGODB_DB=localdrop
   SESSION_SECRET=put-a-random-secret-of-at-least-32-characters-here
   PORT=4173
   PUBLIC_URL=
   GOOGLE_CLIENT_ID=
   GOOGLE_CLIENT_SECRET=
   ```

   `PUBLIC_URL` can stay blank for local Wi-Fi and hotspot use. Set it to the public HTTPS base URL when deploying a relay. Keep `.env` private; it is listed in `.gitignore`.

3. To enable Google sign-in, create an OAuth 2.0 **Web application** client in Google Cloud Console. Set its authorized redirect URI to `http://localhost:4173/auth/google/callback` for laptop-only local sign-in, or `<PUBLIC_URL>/auth/google/callback` for an HTTPS deployment. Put the client ID and secret in the matching `.env` settings above. Google sign-in on other devices requires the HTTPS deployment; it is not supported on a local Wi-Fi IP address.

4. Install the app dependencies and start the server:

   ```powershell
   npm install
   npm start
   ```

5. Open `http://localhost:4173/login` on the laptop. On the phone, open the network link printed in the terminal. Create an account once, then sign in with the same email and password on the other device. When configured, Google sign-in creates an account on first use and links a verified Google email to a matching existing account.

## Deploy a public demo on Render

The repository includes `render.yaml` for a free Render web service. Push this project to a GitHub repository, create a new Blueprint in Render from that repository, and enter `MONGODB_URI` when Render asks for the unsynced environment value. The Blueprint generates `SESSION_SECRET` and sets `MONGODB_DB`. After the first deploy, set `PUBLIC_URL` to the service's HTTPS URL in the Render environment and redeploy. To enable Google sign-in, add `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` there, then register `<PUBLIC_URL>/auth/google/callback` in Google Cloud Console. Free Render services can sleep and have an ephemeral filesystem, so this app keeps uploaded file bytes in MongoDB GridFS. MongoDB capacity still limits how much can be queued.

## Add and use devices

Signing into the same account automatically adds that browser to the device list. Open **Devices** to see or remove devices. To transfer nearby, connect both devices to the same Wi-Fi or hotspot. Choose the receiving device before sending; open LocalDrop there and tap **Receive** when the delivery appears.

For a phone hotspot, connect the laptop to the phone's hotspot and use a printed **On your phone** network address. Do not use `localhost` on the phone. If the link times out, allow Node.js through Windows Firewall on the hotspot network.

History items expire after two hours. Queued deliveries expire after seven days. A server cleanup job checks every ten minutes and removes expired transfer records and their GridFS file contents from MongoDB. The receiver can accept or decline each queued file. Removing a device also removes its queued deliveries.

## Remote delivery

For devices on different networks, deploy this server on a public HTTPS host. Set `PUBLIC_URL` and `PORT` as required by that host. User/device/transfer metadata, text, and file bytes are stored in MongoDB; file bytes use GridFS, which stores large files in chunks. Pair devices by signing into the same account at the public URL. The sender can go offline after upload; recipients can download while the server and MongoDB are online. MongoDB storage quotas still apply, so monitor database capacity and set transfer expiry appropriately.

The browser requires a tap to receive a queued file. Automatic background download and selecting a destination folder are planned for the native app phase.
=======
# LocalDrop
>>>>>>> 832837c12fe6dcf800055372d0d551f2e0256fc5
