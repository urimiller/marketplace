# ISA Market

Web app for the ISA International School of Amsterdam 4th grade marketplace.

## Features

1. Shopper display at `/shop`
2. Statistics display at `/stats`
3. Admin cashier desk at `/admin`
4. One-tap sale modal with no cash-entry step
5. Live pricing that rises as stock drops
6. Lucky Block wheel with 25% no-prize chance
7. Realtime sync across connected screens
8. Add new products from the admin page with photo, quantity, and price
9. Local persistence in `data/market-state.json`
10. Optional real product image at `public/assets/minecraft-cube-photo.jpg`

## Run Locally

1. Install dependencies:

   `npm install`

2. Start the app:

   `npm start`

3. Open:

   `http://127.0.0.1:3000/shop`

## Run On School Wi-Fi

Start the app so other iPads can reach it:

`HOST=0.0.0.0 npm start`

Then open the host machine's local IP address on each iPad:

1. `/shop`
2. `/stats`
3. `/admin`

## Admin PIN

Default PIN:

`4242`

## Minecraft Cube Photo

If you want the shopper screen to use the real cube photo, place the image file here:

`public/assets/minecraft-cube-photo.jpg`

The app will automatically use it for the Minecraft Infinity Cube card and fall back to built-in artwork if the file is missing.
