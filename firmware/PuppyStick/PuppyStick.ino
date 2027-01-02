// M5StickS3 (K150). Phone sets UTC after each cold boot; saved records survive power loss.
#include <M5Unified.h>
#include <Preferences.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <esp_random.h>
#include <esp_timer.h>

constexpr char SERVICE[] = "7392b780-22bf-4852-9687-0c9931355a00";
constexpr char RECORD[] = "7392b780-22bf-4852-9687-0c9931355a01";
constexpr char CONTROL[] = "7392b780-22bf-4852-9687-0c9931355a02";
constexpr char RECOVER[] = "7392b780-22bf-4852-9687-0c9931355a03";
constexpr uint32_t MIN_UTC = 1704067200;
constexpr size_t CAPACITY = 64;
struct Press { uint8_t id[16]; uint32_t utc; };
static_assert(sizeof(Press) == 20, "Default BLE payload");
struct Journal { uint32_t count; Press events[CAPACITY]; };
Journal journal;
Preferences prefs;
SemaphoreHandle_t lock;
uint8_t owner[16];
bool paired, authorized, clockSet, dirty = true;
uint32_t clockBase;
int64_t baseUs, pairingUntil;
const char* feedback = "";

bool saveJournal() {
    return prefs.putBytes("queue", &journal, sizeof journal) == sizeof journal;
}

class Link : public BLEServerCallbacks {
    void onDisconnect(BLEServer*) override {
        xSemaphoreTake(lock, portMAX_DELAY);
        authorized = false;
        xSemaphoreGive(lock);
        BLEDevice::startAdvertising();
    }
};

class Head : public BLECharacteristicCallbacks {
    void onRead(BLECharacteristic* ch) override {
        xSemaphoreTake(lock, portMAX_DELAY);
        uint8_t status = authorized ? 0 : 255;
        if (authorized && journal.count) ch->setValue((uint8_t*)&journal.events[0], sizeof(Press));
        else ch->setValue(&status, 1);
        xSemaphoreGive(lock);
    }
};

class Commands : public BLECharacteristicCallbacks {
    void onWrite(BLECharacteristic* ch) override {
        auto data = ch->getValue();
        const auto* p = (const uint8_t*)data.c_str();
        xSemaphoreTake(lock, portMAX_DELAY);
        if (data.length() == 17 && p[0] == 1) {
            if (!paired && esp_timer_get_time() < pairingUntil &&
                prefs.putBytes("owner", p + 1, sizeof owner) == sizeof owner) {
                memcpy(owner, p + 1, sizeof owner);
                paired = true;
            }
            authorized = paired && memcmp(owner, p + 1, sizeof owner) == 0;
        } else if (authorized && data.length() == 5 && p[0] == 2) {
            uint32_t utc;
            memcpy(&utc, p + 1, 4);
            if (utc >= MIN_UTC) {
                clockBase = utc;
                baseUs = esp_timer_get_time();
                // Relative timestamps from this boot become UTC when the phone reconnects.
                bool changed = false;
                for (uint32_t i = 0; i < journal.count; i++) {
                    auto& stamp = journal.events[i].utc;
                    if (stamp && stamp < MIN_UTC) {
                        stamp = utc - (baseUs / 1000000 - (stamp - 1));
                        changed = true;
                    }
                }
                if (changed && !saveJournal()) {
                    // Stored relative timestamps still belong to this boot. Retry next sync.
                    prefs.getBytes("queue", &journal, sizeof journal);
                    authorized = false;
                    feedback = "Clock save failed";
                    dirty = true;
                    xSemaphoreGive(lock);
                    return;
                }
                clockSet = true;
                feedback = "Clock synced";
            }
        } else if (authorized && data.length() == 17 && p[0] == 3 && journal.count &&
                   memcmp(journal.events[0].id, p + 1, 16) == 0) {
            Press first = journal.events[0];
            journal.count--;
            memmove(journal.events, journal.events + 1, journal.count * sizeof(Press));
            if (!saveJournal()) {
                memmove(journal.events + 1, journal.events, journal.count * sizeof(Press));
                journal.events[0] = first;
                journal.count++;
                feedback = "Storage error";
            } else feedback = "Sent to phone";
        }
        dirty = true;
        xSemaphoreGive(lock);
    }
};

// If the device lost power before it got a clock reference, the owner can supply the time.
class RecoverTime : public BLECharacteristicCallbacks {
    void onWrite(BLECharacteristic* ch) override {
        auto data = ch->getValue();
        xSemaphoreTake(lock, portMAX_DELAY);
        if (authorized && data.length() == sizeof(Press) && journal.count &&
            journal.events[0].utc == 0 && memcmp(data.c_str(), journal.events[0].id, 16) == 0) {
            uint32_t utc;
            memcpy(&utc, data.c_str() + 16, 4);
            if (utc >= MIN_UTC) {
                journal.events[0].utc = utc;
                if (!saveJournal()) journal.events[0].utc = 0;
            }
        }
        xSemaphoreGive(lock);
    }
};

void setup() {
    M5.begin(M5.config());
    M5.Display.setRotation(1);
    M5.Display.setBrightness(42);
    M5.Display.setTextSize(2);
    lock = xSemaphoreCreateMutex();
    if (!prefs.begin("puppystick") ||
        (prefs.isKey("queue") && prefs.getBytes("queue", &journal, sizeof journal) != sizeof journal) ||
        journal.count > CAPACITY ||
        (prefs.isKey("owner") && prefs.getBytes("owner", owner, sizeof owner) != sizeof owner)) {
        M5.Display.println("Storage error");
        while (true) delay(1000);
    }
    bool lostClock = false;
    for (uint32_t i = 0; i < journal.count; i++) {
        auto& stamp = journal.events[i].utc;
        if (stamp && stamp < MIN_UTC) { stamp = 0; lostClock = true; }
    }
    if (lostClock && !saveJournal()) {
        M5.Display.println("Clock storage error");
        while (true) delay(1000);
    }
    paired = prefs.isKey("owner");
    BLEDevice::init("Puppy Stick");
    auto* server = BLEDevice::createServer();
    server->setCallbacks(new Link());
    auto* service = server->createService(SERVICE);
    service->createCharacteristic(RECORD, BLECharacteristic::PROPERTY_READ)->setCallbacks(new Head());
    service->createCharacteristic(CONTROL, BLECharacteristic::PROPERTY_WRITE)->setCallbacks(new Commands());
    service->createCharacteristic(RECOVER, BLECharacteristic::PROPERTY_WRITE)->setCallbacks(new RecoverTime());
    service->start();
    BLEDevice::getAdvertising()->addServiceUUID(SERVICE);
    BLEDevice::getAdvertising()->setScanResponse(true);
    BLEDevice::startAdvertising();
}

void loop() {
    M5.update();
    xSemaphoreTake(lock, portMAX_DELAY);
    if (!paired && M5.BtnB.wasHold()) {
        pairingUntil = esp_timer_get_time() + 60000000;
        feedback = "Pair for 60s";
        dirty = true;
    }
    if (M5.BtnA.wasPressed()) {
        if (journal.count == CAPACITY) feedback = "Full - sync now";
        else {
            auto& press = journal.events[journal.count++];
            esp_fill_random(press.id, sizeof press.id);
            press.id[6] = (press.id[6] & 15) | 64;
            press.id[8] = (press.id[8] & 63) | 128;
            const int64_t now = esp_timer_get_time();
            press.utc = clockSet ? clockBase + (now - baseUs) / 1000000 : 1 + now / 1000000;
            if (saveJournal()) feedback = "Puppy saved!";
            else { journal.count--; feedback = "Save failed"; }
        }
        dirty = true;
    }
    if (dirty) {
        M5.Display.fillScreen(TFT_BLACK);
        M5.Display.setCursor(4, 4);
        M5.Display.printf("Puppy Stick\n\n%u pending\n%s\n%s", (unsigned)journal.count,
            !paired ? "Hold B to pair" : clockSet ? "A: log puppy" : "Open app to sync", feedback);
        dirty = false;
    }
    xSemaphoreGive(lock);
    delay(10);
}
