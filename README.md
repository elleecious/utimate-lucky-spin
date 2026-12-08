# The Ultimate Lucky Spin – Kaban Hotel & Casino Boracay
Run: `npm install && npm start` on the server PC (Node 18+). Then open on the LAN (replace SERVER_IP):
- Admin laptop: http://SERVER_IP:3000/admin/ (default password `admin123` – CHANGE IT)
- Trigger tablet: http://SERVER_IP:3000/trigger/ (just one SPIN NOW button)
- LED wall PC: http://SERVER_IP:3000/display/ (click START once to enable sound + fullscreen)
  - Includes a lightweight animated casino ambience (floating card suits, poker chips and subtle gold particles); it runs locally with Canvas and requires no external CDN.

Before launch (Admin): 1) configure the 10 prize amounts and their individual probabilities under Wheel Configuration, 2) ensure probabilities total exactly 100%, 3) have Events & Promotions verify the configured prizes and weighted probabilities, 4) set promotion and awarding settings, and 5) change the default admin password.

Wheel probabilities support 0.01% increments. All 10 visual segments remain equal at exactly 36° each (360° total), regardless of their configured winning probabilities. Combined probability is automatically calculated for repeated prize amounts. The server selects the winning segment using cryptographically secure weighted random selection before the animation. Prize/probability changes reset verification; spins remain blocked until the updated configuration is verified.

Refreshes/reconnects restore the saved transaction (no re-draw). Admin releases each draw via READY FOR NEXT PLAYER.
Data: a single JSON file at backend/database/data.json (copy it to back up; also use Admin > Backup). Styling uses Tailwind CSS, prebuilt to frontend/assets/css/app.css (works offline). To change styles: edit input.css or the HTML classes, then run `npm run build:css`.

