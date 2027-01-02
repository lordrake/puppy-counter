# Puppy Stick prototype · M5StickS3 (K150)

The front A button logs one sighting per press. The Stick confirms a save on its display only after writing the event to nonvolatile flash. It holds up to 64 unsynced presses; a full queue refuses additional presses and displays “Full - sync now.”

## Flash and pair

1. In Arduino IDE, install the M5Stack board package (3.2.5) using the [M5StickS3 setup guide](https://docs.m5stack.com/en/arduino/m5sticks3/program). Select **M5StickS3**, install **M5Unified 0.3.3** and **M5GFX 0.3.3**, open `PuppyStick.ino`, and upload over USB.
2. Open the prototype version of Puppy Counter in Android Chrome or its installed PWA on HTTPS. Sign in once while online. The Bluetooth feature uses the existing account and offline queue. A plain HTTP LAN IP cannot provide Web Bluetooth.
3. On the Stick hold side **B** until “Pair for 60s” appears. On the counter tap **Sync button**, choose **Puppy Stick**, and wait for “Stick is up to date.” This sets the clock. The initial pairing is bound to this account and browser installation. Keep that browser's site data. This prototype does not provide account transfer or recovery of a lost pairing.
4. Leave the Stick powered on during the walk. The phone can be locked, offline, or elsewhere. Press front **A** per sighting. Previously saved presses survive a restart. New presses before the next clock sync are timed relative to startup. If power is lost again before the phone can supply a clock reference, the count survives and the PWA asks you for its time during import.
5. Bring the Stick near the phone and open the counter or return to it. When the browser can recover the granted device, it checks automatically. Otherwise tap **Sync button** and select it again. The phone can import offline after the offline page has been cached. Reopen online with the same account to upload to the database.

## Transfer and device check

The Stick sends the oldest queued UUID and its UTC timestamp over a custom BLE service. Only after the phone's IndexedDB transaction completes does it acknowledge that UUID. Disconnecting before acknowledgment leaves the record available for replay. Django already deduplicates by account and UUID. Bluetooth transfers in this personal-device prototype use an application pairing token; the prototype does not implement BLE bonding.

For a physical test, pair and set the clock, disable mobile data and Wi-Fi while keeping Bluetooth enabled, then lock the phone. Record ten presses and check for ten confirmations on the Stick. Power-cycle it, reopen Puppy Counter, and sync while offline. The Stick should reach zero pending. Reconnect the phone to the internet, check that History gained exactly ten sightings at their original times, and sync again to confirm there are no duplicates. Also try a second signed-in account; it should be unable to drain the paired Stick.
