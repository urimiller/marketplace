# ISA Market Place Design

## 1. Project Goal

Build a simple web application for the ISA International School of Amsterdam 4th grade market day.

The app will run in web browsers on iPads and support three roles at the same time:

1. Shopper Display iPad
   Shows products, live prices, and remaining stock so shoppers can see what is available.
2. Statistics Display iPad
   Shows live sales performance for the student team.
3. Admin/Cashier iPad
   Used by the kids to sell products, manage stock, receive payments, and run the lucky block flow.

All screens must update live when a sale happens.

## 2. Business Concept

There are 3 products at launch:

1. Minecraft Infinity Cube
   Type: known product
   Material: PETG plastic, 3D printed
   Starting price: 2.00 EUR
2. Fidget Spiral Cone
   Type: known product
   Material: PETG plastic, 3D printed
   Starting price: 2.00 EUR
3. Lucky Block
   Type: mystery product
   Customer does not know which known product they will receive
   Starting price: 1.50 EUR

Business rules:

1. Known products start at 2.00 EUR.
2. Lucky Block starts at 1.50 EUR.
3. Lucky Block has a 25% chance to win nothing and a 75% chance to win a real prize.
4. Prices rise automatically as stock gets lower.
5. No product may ever cost more than 4.00 EUR.
6. The lucky block result must depend on remaining stock so that inventory stays balanced.
7. The admin screen must tell the cashier which actual item to place into the sold lucky block, or that the box is empty.

## 3. Primary Users

### 3.1 Shoppers

Need to quickly understand:

1. What products exist
2. How much each costs right now
3. How many are left
4. That prices may rise as stock gets lower
5. That buying sooner is better

### 3.2 Student Cashiers/Admins

Need to:

1. Add sales quickly with very few taps
2. See current stock and pricing
3. Sell known items
4. Sell lucky blocks
5. Be told what item the lucky block contains
6. Correct mistakes safely
7. Restock if needed

### 3.3 Student Team / Teachers

Need to:

1. Watch total revenue live
2. See which products are selling best
3. See remaining stock
4. See number of sales
5. Understand how the market is performing

## 4. Product Vision

The experience should feel like a real mini-shop:

1. Shoppers see scarcity and urgency.
2. Cashiers operate a simple point-of-sale.
3. The team sees live business statistics.
4. Lucky block purchases feel fun, fair, and suspenseful.

The application should be simple enough for 4th grade students to use with confidence.

## 5. Core Screens

## 5.1 Shopper Display

Purpose:
Show all products in a large, attractive display for shoppers.

Content:

1. Product card for each item
2. Product name
3. Big current price
4. Remaining quantity
5. Stock urgency message
6. Visual hint that prices can increase as stock gets lower
7. For Lucky Block: short explanation that the surprise depends on what is still available
8. For Lucky Block: clear note that there is a 25% chance of getting no prize

Behavior:

1. Auto-refresh live through websocket or realtime sync
2. When stock changes, quantity updates immediately
3. When price changes, animate the new price briefly
4. When an item is nearly sold out, show stronger urgency styling
5. If product sells out, show "Sold Out"

Suggested layout:

1. Full-screen dashboard
2. Three large product tiles in one row on landscape iPad
3. Strong visual hierarchy for price and remaining stock

Suggested messages:

1. "Prices may rise as stock gets lower"
2. "Only 3 left"
3. "Buy now before the price goes up"

## 5.2 Statistics Display

Purpose:
Show live business performance for the student team.

Content:

1. Total revenue
2. Number of items sold
3. Number of lucky blocks sold
4. Lucky block win rate
5. Lucky block no-prize count
6. Sales by product
7. Remaining stock by product
8. Best seller
9. Average selling price by product
10. Timeline or recent sales feed

Behavior:

1. Updates live after every sale
2. Numbers animate upward when revenue increases
3. Best seller changes dynamically
4. Can include a simple bar chart for sold quantity

Suggested layout:

1. Top row:
   Total revenue, total sold, remaining stock
2. Middle row:
   Product performance cards
3. Bottom row:
   Live recent sales activity

## 5.3 Admin/Cashier Screen

Purpose:
Provide a simple, fast point-of-sale interface.

Main capabilities:

1. Sell one or more products
2. Accept cash entry
3. Show total due
4. Show change to give back
5. Reduce stock automatically
6. Trigger lucky block spin
7. Reveal what the lucky block contains
8. Reveal when lucky block wins nothing
9. Adjust stock manually
10. Undo last sale or void a mistaken sale

Suggested sections:

1. Current inventory panel
2. Product sell buttons
3. Current cart
4. Payment panel
5. Live pricing preview
6. Lucky block result panel
7. Admin actions panel

Fast cashier flow:

1. Tap product to add to cart
2. See current dynamic price
3. Enter cash received
4. Confirm sale
5. If lucky block was sold, show spinning wheel
6. After spin, display either the winning product or "No Prize"
7. Record lucky block outcome
8. Reduce winning underlying product stock by 1 only when there is a prize
9. Tell cashier exactly what to hand over, or to hand over an empty lucky block

## 6. Inventory Model

Each real product has inventory:

1. Minecraft Infinity Cube inventory
2. Fidget Spiral Cone inventory

Lucky Block is also sold as its own product, but it does not have independent physical contents. It represents a mystery selection taken from the remaining known products.

Recommended stock model:

1. `minecraft_cube_stock`
2. `spiral_cone_stock`
3. `lucky_block_shell_stock` optional only if physical packaging matters

Operationally, a lucky block sale consumes:

1. One lucky block sale event
2. Zero or one real known product depending on the wheel result
3. Optionally one packaging unit if you have separate boxes/bags

Important design choice:
Lucky block should not create fake inventory. It should draw from real known inventory.

## 7. Pricing Design

## 7.1 Goals

The automatic pricing system should:

1. Reward early buyers
2. Create urgency
3. Stay easy to explain to children
4. Never exceed 4.00 EUR
5. Change in predictable small steps

## 7.2 Starting Prices

1. Minecraft Infinity Cube: 2.00 EUR
2. Fidget Spiral Cone: 2.00 EUR
3. Lucky Block: 1.50 EUR

## 7.3 Recommended Price Algorithm

Use stock percentage remaining compared to the initial stock of each item.

Definitions:

1. `initial_stock`
2. `current_stock`
3. `stock_ratio = current_stock / initial_stock`

Known products price ladder:

1. If stock ratio > 75%, price = 2.00
2. If stock ratio <= 75%, price = 2.50
3. If stock ratio <= 50%, price = 3.00
4. If stock ratio <= 25%, price = 3.50
5. If stock ratio <= 10%, price = 4.00

Lucky Block price ladder:

1. If average known stock ratio > 75%, price = 1.50
2. If average known stock ratio <= 75%, price = 2.00
3. If average known stock ratio <= 50%, price = 2.50
4. If average known stock ratio <= 25%, price = 3.00
5. If average known stock ratio <= 10%, price = 3.50
6. Absolute cap = 4.00

Why this is good:

1. Children can explain it easily
2. Prices move in visible steps
3. There is no confusing decimal math
4. The cap is always respected

Alternative future option:
Use smaller 0.25 EUR steps, but for launch the ladder above is clearer.

## 7.4 Price Recalculation Rules

Recalculate prices whenever:

1. A sale is completed
2. Stock is manually adjusted
3. A void/undo is performed
4. Initial stock settings are changed

All connected screens should receive the new prices immediately.

## 8. Lucky Block Design

## 8.1 Product Promise

When a shopper buys a Lucky Block, they pay a lower starting price for a suspense game. There is a 25% chance of getting no prize and a 75% chance of winning a real item from the actual remaining known products.

## 8.2 Fairness Rule

The wheel should always reserve:

1. 25% probability for `No Prize`
2. 75% probability shared across the real known products

The 75% prize portion should be weighted by remaining stock of the real known products.

Example:

1. Minecraft cubes left: 8
2. Spiral cones left: 2

Then the wheel chances are:

1. No Prize: 25%
2. Minecraft Infinity Cube: 60%
3. Fidget Spiral Cone: 15%

Why:

1. The no-prize rule is fixed and easy to explain
2. The prize outcomes still reflect real remaining stock
3. Inventory stays balanced over time

## 8.3 Lucky Block Spin Flow

1. Cashier adds Lucky Block to cart
2. Cashier confirms payment
3. System locks the sale
4. Wheel opens on admin screen
5. Wheel includes one `No Prize` segment with 25% probability
6. Prize segments share the remaining 75% probability, weighted by remaining real stock
7. System precomputes the result before animation starts
8. Spin animation runs for 3 to 5 seconds
9. Screen reveals either `No Prize` or the winning item
10. If prize was won, admin screen says:
   "Put in Lucky Block: Minecraft Infinity Cube"
11. If no prize was won, admin screen says:
   "No prize this time"
12. Underlying known product stock is decremented only if a prize is won
13. Shopper and stats displays update

Important:
The winning result must be decided before the animation starts, and the animation only reveals it. This prevents animation timing from affecting fairness.

## 8.4 Sold Out Rules

1. If one known product is sold out, it must not appear on the wheel
2. If both known products are sold out, the wheel may still offer only `No Prize` if you want to keep selling empty lucky blocks, but this is not recommended
3. Recommended rule: if both known products are sold out, Lucky Block becomes unavailable
4. Shopper display should show Lucky Block as sold out if there are no underlying products left

## 8.5 Admin Instructions

After each lucky block sale, show a full-screen result card:

1. Either `No Prize` or the winning item name
2. Product picture/icon if a prize was won
3. "Put this item in the lucky block" or "No item goes in this lucky block"
4. "Remaining after this sale: X" if a prize was won

This should remain visible until the cashier confirms they packed it.

## 9. Sales and Payment Flow

## 9.1 Known Product Sale

1. Cashier taps product
2. Cart shows item and current price
3. Cashier enters cash received
4. System calculates change
5. Cashier confirms sale
6. Stock decreases
7. Price may update
8. Shopper and stats screens refresh live

## 9.2 Lucky Block Sale

1. Cashier taps Lucky Block
2. Cart shows current Lucky Block price
3. Cashier enters cash received
4. System calculates change
5. Cashier confirms sale
6. Wheel result is chosen based on remaining stock
7. Spin animation plays
8. Admin is told either what to pack or that no prize was won
9. Underlying product stock decreases only when a prize is won
10. Shopper and stats screens refresh live

## 9.3 Multiple Items in One Cart

The admin screen should support:

1. One or more known products
2. Multiple lucky blocks
3. Mixed carts

Recommended launch simplification:
Process each lucky block one at a time after payment, even if there are multiple in the cart. This keeps the wheel experience easy to understand.

## 10. Data Design

## 10.1 Entities

### Product

Fields:

1. `id`
2. `name`
3. `kind` (`known`, `mystery`)
4. `base_price_cents`
5. `current_price_cents`
6. `price_cap_cents`
7. `initial_stock`
8. `current_stock` for known items, or computed availability for mystery
9. `active`
10. `display_order`

### Inventory Item

Fields:

1. `id`
2. `product_id`
3. `initial_quantity`
4. `remaining_quantity`
5. `restocked_quantity_total`

### Sale

Fields:

1. `id`
2. `created_at`
3. `cashier_name` optional
4. `total_cents`
5. `cash_received_cents`
6. `change_given_cents`
7. `status` (`completed`, `voided`)

### Sale Line

Fields:

1. `id`
2. `sale_id`
3. `product_id`
4. `quantity`
5. `unit_price_cents`
6. `line_total_cents`
7. `metadata`

For lucky block metadata:

1. `resolved_product_id`
2. `resolution_method = weighted_stock_spin`
3. `odds_snapshot`
4. `is_no_prize`

### Inventory Adjustment

Fields:

1. `id`
2. `product_id`
3. `delta`
4. `reason`
5. `created_at`
6. `created_by`

### Price History

Fields:

1. `id`
2. `product_id`
3. `old_price_cents`
4. `new_price_cents`
5. `reason`
6. `created_at`

## 10.2 Derived Metrics

1. Total revenue
2. Revenue by product
3. Units sold by product
4. Lucky block count
5. Lucky block no-prize count
6. Lucky block win rate
7. Real product allocation from lucky block sales
8. Best seller
9. Sell-through rate
10. Remaining stock percentage

## 11. Realtime Sync

The app needs all screens to stay in sync.

Recommended approach:

1. Single backend server
2. WebSocket or Socket.IO style realtime channel
3. All screens subscribe to:
   inventory updates, price updates, sales updates, statistics updates

Events:

1. `sale.completed`
2. `sale.voided`
3. `inventory.changed`
4. `price.changed`
5. `luckyblock.resolved`

Realtime update expectations:

1. Shopper display updates within 1 second
2. Stats display updates within 1 second
3. Admin display gets immediate confirmation

## 12. Technical Architecture

## 12.1 Recommended Stack

For simplicity and reliability on local school Wi-Fi:

Frontend:

1. Next.js or React SPA
2. Responsive layout optimized for iPad landscape
3. Large touch targets

Backend:

1. Node.js server
2. Lightweight API routes
3. WebSocket realtime updates

Database:

1. SQLite for launch

Why SQLite is enough:

1. Very small scale
2. Few concurrent users
3. Easy setup
4. No cloud dependency required

Hosting recommendation:

1. Run on one teacher laptop or mini PC on the same network
2. All iPads connect to the local server URL

Example:

1. `http://192.168.x.x:3000/shop`
2. `http://192.168.x.x:3000/stats`
3. `http://192.168.x.x:3000/admin`

## 12.2 Why Web Browser Is a Good Fit

1. No App Store deployment
2. Works on school iPads
3. Easy to open in Safari
4. Fast to iterate
5. One codebase for all screens

## 13. Route Design

Recommended routes:

1. `/shop`
   Shopper display
2. `/stats`
   Statistics display
3. `/admin`
   Cashier/admin point of sale
4. `/admin/inventory`
   Stock adjustments
5. `/admin/history`
   Sales history and undo
6. `/admin/settings`
   Product prices and initial stock setup

## 14. UI/UX Design Principles

## 14.1 General

1. Large text for distance viewing
2. Large tap areas for children
3. Minimal typing
4. Color coding for stock urgency
5. Clear confirmation after every action
6. No clutter

## 14.2 Shopper Display Style

1. Bold, playful, market-like
2. Bright colors
3. Product-first layout
4. Clear urgency badges

Suggested stock colors:

1. Green: plenty available
2. Orange: getting low
3. Red: almost sold out
4. Gray: sold out

## 14.3 Admin Style

1. Functional and easy to scan
2. Big sell buttons
3. High contrast
4. Clear totals
5. Safe undo actions

## 14.4 Stats Style

1. Celebration-oriented
2. Big revenue number
3. Friendly charts
4. Motion when sales happen

## 15. Detailed Admin Features

## 15.1 Sell Buttons

Each product card shows:

1. Product name
2. Current price
3. Remaining stock
4. Add to cart button

## 15.2 Cart

Shows:

1. Line items
2. Quantities
3. Unit prices locked at time of adding or at checkout
4. Total due
5. Remove item option
6. Clear cart option

Recommended rule:
Lock the final unit price at the moment the cashier confirms the sale, not when the item is first tapped. This prevents stale pricing.

## 15.3 Cash Input

Quick cash buttons:

1. 1 EUR
2. 2 EUR
3. 5 EUR
4. 10 EUR

Features:

1. Add received amount
2. Show amount due
3. Show change clearly
4. Warn if cash received is too low

## 15.4 Undo / Void

Needed because children may tap the wrong item.

Rules:

1. Undo last sale quickly
2. Void any sale from history with teacher/admin confirmation
3. Recalculate stock and prices after void
4. Lucky block void must restore the resolved underlying product inventory too

## 15.5 Manual Inventory Adjustments

Allow:

1. Add stock
2. Remove damaged/lost stock
3. Reset initial stock before event starts

Each change should be logged.

## 16. Statistics Definitions

## 16.1 Core KPIs

1. Total revenue
2. Total units sold
3. Units sold by product
4. Current stock by product
5. Sell-through percentage
6. Lucky block distribution

## 16.2 Extra Fun Metrics

1. "Top Seller Right Now"
2. "Most Popular Surprise Result"
3. "Revenue This Hour"
4. "Last Sale"

## 17. Edge Cases

1. Product reaches zero stock during checkout
   Revalidate stock before confirming sale
2. Lucky block requested when no known stock remains
   Block sale and show sold out
3. Network disconnect on one iPad
   Auto-reconnect and reload current state
4. Browser refresh on display iPad
   Screen should recover automatically
5. Duplicate tap on confirm sale
   Backend should protect against double submission
6. Cashier accidentally closes wheel
   Result should still be stored and recoverable

## 18. Security and Access

Because this is a school event, security can be lightweight but still sensible.

Recommended:

1. Shopper and stats screens are public routes
2. Admin screen has a simple PIN code
3. Dangerous actions require PIN re-entry:
   void sale, reset stock, edit settings

## 19. Deployment and Operations

## 19.1 Event Setup

Before the market opens:

1. Enter initial stock counts
2. Confirm base prices
3. Test all three iPads
4. Open each route in Safari
5. Put each iPad in guided access or kiosk-like mode if possible

## 19.2 During Event

1. Teacher laptop hosts server
2. iPads stay on charger if possible
3. One person monitors Wi-Fi and battery

## 19.3 After Event

1. Export sales summary
2. Save revenue totals
3. Keep history for class discussion

## 20. Reporting

Recommended export options:

1. CSV of sales
2. Simple summary report:
   total revenue, units sold, per-product breakdown, lucky block outcomes

This can help the students reflect on:

1. Supply and demand
2. Pricing strategy
3. Which product was most popular

## 21. Proposed MVP Scope

For version 1, build:

1. Shopper display
2. Stats display
3. Admin cashier screen
4. Live inventory
5. Dynamic pricing ladder
6. Lucky block weighted wheel with 25% no-prize chance
7. Undo last sale
8. Manual stock adjustment

Do not build in MVP:

1. Multi-user admin permissions
2. Complex receipt printing
3. Online payments
4. Cloud hosting
5. Advanced analytics filters

## 22. Recommended Initial Stock Setup

This is configurable, but a good example:

1. Minecraft Infinity Cube: 12
2. Fidget Spiral Cone: 12
3. Lucky Block packaging: optional 12

Lucky block sellability should depend on real known stock, not only packaging count.

## 23. Suggested Success Criteria

The launch is successful if:

1. Cashier can complete a sale in under 10 seconds
2. Shopper display updates live after every sale
3. Statistics display always matches the real totals
4. Lucky block always resolves to available stock only
5. Prices never exceed 4.00 EUR
6. Children can use admin flow with minimal help

## 24. Build Plan After Design Approval

Recommended implementation order:

1. Create data model and local database
2. Build admin cashier flow first
3. Add live inventory and pricing engine
4. Add shopper display
5. Add stats display
6. Add lucky block wheel
7. Add undo/history and stock adjustment
8. Test on iPad Safari

## 25. Key Product Decisions

Recommended final decisions for version 1:

1. Use one shared web app with three routes
2. Use SQLite and local network hosting
3. Use a lucky block wheel with a fixed 25% no-prize segment and a 75% prize pool weighted by remaining stock
4. Use a simple step-based dynamic pricing ladder
5. Cap every product at 4.00 EUR
6. Require admin PIN for sensitive actions
7. Keep the UI playful for shoppers and simple for cashiers

## 26. Open Questions Before Build

These can be decided next:

1. Exact initial stock counts for each product
2. Whether lucky block needs separate packaging inventory
3. Whether one admin user is enough
4. Whether to include sound effects on the spin wheel
5. Whether the shopper display should show product photos or illustrations
