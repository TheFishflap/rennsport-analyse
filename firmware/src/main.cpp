// Bewegungssensor für Fahrer und Motorrad, M5Stack Capsule (ESP32-S3, BMI270, microSD).
// Vor dem Stint gleichen alle Geräte ihre Uhren per Funk mit dem Motorradsensor ab, während der Fahrt ist
// der Funk aus. Dateiformat: src/core/formats/rsk.ts in der Rennsport-Analyse.
#include <Arduino.h>
#include <SD.h>
#include <SPI.h>
#include <SparkFun_BMI270_Arduino_Library.h>
#include <WiFi.h>
#include <Wire.h>
#include <esp_now.h>
#include <esp_rom_crc.h>
#include <esp_timer.h>
#include <esp_wifi.h>

namespace pin {
constexpr int HOLD = 46, BUTTON = 42, BUZZER = 2, SDA_ = 8, SCL_ = 10, SD_CS = 11, SD_MOSI = 12, SD_CLK = 14, SD_MISO = 39;
}
constexpr uint32_t BLOCK_MAGIC = 0x314B5352;  // "RSK1"
constexpr uint32_t BEACON_MAGIC = 0x424B5352; // "RSKB"
constexpr int SAMPLES = 40, HZ = 200, CHANNEL = 1;
constexpr uint8_t DATA = 0, SYNC = 1;

// Jeder Block steht für sich, damit nach Sturz oder Akkuende höchstens die letzten Sekunden fehlen.
struct __attribute__((packed)) Block {
  uint32_t magic, seq;
  int64_t t_us;     // eigene Uhr beim ersten Messwert
  uint8_t role, kind, count, version;
  uint32_t session;
  uint32_t span_us; // erster bis letzter Messwert
  union {
    int16_t v[SAMPLES][6]; // Beschleunigung 16 g, Drehrate 2000 °/s auf 32768
    int64_t offset_us;     // SYNC: Uhr des Motorradsensors minus eigene Uhr
  };
  uint32_t crc;
};
static_assert(sizeof(Block) == 512, "Der Block muss genau einen Sektor füllen");

struct __attribute__((packed)) Beacon {
  uint32_t magic, boot, session;
  int64_t t_us;
  uint8_t start;
};

enum class State { Ready, Recording, Finishing };
State state = State::Ready;
uint8_t role = 255; // 0 Motorrad, 1 oberer Rücken, 2 Becken
uint32_t session = 0, boot = 0, seq = 0;
BMI270 imu;
File file;
QueueHandle_t full, empty;
Block pool[24];
volatile bool sampling = false, overrun = false;

// ---------------------------------------------------------------- Uhrenabgleich
portMUX_TYPE lock = portMUX_INITIALIZER_UNLOCKED;
struct { uint32_t boot, session; int64_t best; int count; int64_t since; bool start; } heard = {};

void onBeacon(const uint8_t *data, int len) {
  const int64_t now = esp_timer_get_time();
  Beacon b;
  if (role == 0 || len != sizeof b) return;
  memcpy(&b, data, sizeof b);
  if (b.magic != BEACON_MAGIC) return;
  portENTER_CRITICAL(&lock);
  if (heard.boot != b.boot || now - heard.since > 5000000) heard = {b.boot, 0, INT64_MIN, 0, now, false};
  // Funk kommt nie zu früh an: Der größte Wert hatte die kürzeste Laufzeit.
  heard.best = max(heard.best, b.t_us - now);
  heard.count++;
  if (b.start) { heard.start = true; heard.session = b.session; }
  portEXIT_CRITICAL(&lock);
}
#if ESP_IDF_VERSION >= ESP_IDF_VERSION_VAL(5, 0, 0)
void received(const esp_now_recv_info_t *, const uint8_t *d, int n) { onBeacon(d, n); }
#else
void received(const uint8_t *, const uint8_t *d, int n) { onBeacon(d, n); }
#endif

const uint8_t EVERYONE[6] = {255, 255, 255, 255, 255, 255};
void radio(bool on) {
  if (!on) { esp_now_deinit(); WiFi.mode(WIFI_OFF); return; }
  WiFi.mode(WIFI_STA);
  esp_wifi_set_ps(WIFI_PS_NONE);
  esp_wifi_set_channel(CHANNEL, WIFI_SECOND_CHAN_NONE);
  esp_now_init();
  esp_now_register_recv_cb(received);
  esp_now_peer_info_t p = {};
  memcpy(p.peer_addr, EVERYONE, 6);
  p.channel = CHANNEL;
  esp_now_add_peer(&p);
  portENTER_CRITICAL(&lock);
  heard = {};
  portEXIT_CRITICAL(&lock);
}
void sendBeacon(bool start) {
  Beacon b = {BEACON_MAGIC, boot, session, esp_timer_get_time(), start};
  esp_now_send(EVERYONE, reinterpret_cast<uint8_t *>(&b), sizeof b);
}

// ---------------------------------------------------------------- Töne und Strom
void beep(int n, int hz = 3000, int ms = 70) { for (int i = 0; i < n; i++) { tone(pin::BUZZER, hz, ms); delay(ms + 90); } }
void powerOff() { beep(1, 900, 400); digitalWrite(pin::HOLD, LOW); delay(200); esp_deep_sleep_start(); }
[[noreturn]] void fail(int code, const char *why) { for (int i = 0; i < 20; i++) { Serial.println(why); beep(code, 700, 200); delay(1500); } digitalWrite(pin::HOLD, LOW); esp_deep_sleep_start(); }

// ---------------------------------------------------------------- Messen und Schreiben
int16_t raw(float v, float full) { return int16_t(constrain(lroundf(v / full * 32768.f), -32768L, 32767L)); }

void sample(void *) {
  Block *b = nullptr;
  TickType_t tick = xTaskGetTickCount();
  for (;;) {
    vTaskDelayUntil(&tick, pdMS_TO_TICKS(1000 / HZ));
    if (!sampling) { if (b) { if (b->count) xQueueSend(full, &b, 0); else xQueueSend(empty, &b, 0); b = nullptr; } continue; }
    if (!b) { if (xQueueReceive(empty, &b, 0) != pdTRUE) { overrun = true; b = nullptr; continue; } b->count = 0; }
    const int64_t t = esp_timer_get_time();
    if (imu.getSensorData() != BMI2_OK) continue;
    if (b->count == 0) b->t_us = t;
    b->span_us = uint32_t(t - b->t_us);
    int16_t *v = b->v[b->count++];
    v[0] = raw(imu.data.accelX, 16); v[1] = raw(imu.data.accelY, 16); v[2] = raw(imu.data.accelZ, 16);
    v[3] = raw(imu.data.gyroX, 2000); v[4] = raw(imu.data.gyroY, 2000); v[5] = raw(imu.data.gyroZ, 2000);
    if (b->count == SAMPLES) { xQueueSend(full, &b, 0); b = nullptr; }
  }
}

bool writeBlock(Block &b, uint8_t kind) {
  b.magic = BLOCK_MAGIC; b.seq = seq++; b.role = role; b.kind = kind; b.version = 1; b.session = session;
  b.crc = esp_rom_crc32_le(0, reinterpret_cast<uint8_t *>(&b), sizeof b - 4);
  return file.write(reinterpret_cast<uint8_t *>(&b), sizeof b) == sizeof b;
}
void writeSync(int64_t offset) {
  static Block b;
  memset(&b, 0, sizeof b);
  b.t_us = esp_timer_get_time();
  b.offset_us = offset;
  writeBlock(b, SYNC);
  file.flush();
}
/** Abgleich aus mindestens 20 Funkzeichen. */
bool synced(int64_t &offset, bool &start, uint32_t &id, uint32_t &from) {
  if (role == 0) { offset = 0; start = false; id = session; from = boot; return true; }
  portENTER_CRITICAL(&lock);
  const auto h = heard;
  portEXIT_CRITICAL(&lock);
  offset = h.best; start = h.start; id = h.session; from = h.boot;
  return h.count >= 20;
}

uint32_t master = 0; // Startnummer des Motorradsensors, gegen dessen Uhr abgeglichen wurde
void startRecording(int64_t offset) {
  radio(false);
  SD.mkdir("/RSK");
  char name[40];
  snprintf(name, sizeof name, "/RSK/%08X-%u.rsk", unsigned(session), role);
  file = SD.open(name, FILE_WRITE);
  if (!file) fail(4, "Datei laesst sich nicht anlegen");
  seq = 0;
  overrun = false;
  writeSync(offset);
  sampling = true;
  state = State::Recording;
  beep(1, 4000, 500);
}

bool readRole() {
  File f = SD.open("/rolle.txt");
  if (!f) return false;
  String s = f.readString();
  f.close();
  s.trim();
  s.toLowerCase();
  role = s == "motorrad" ? 0 : s == "ruecken" ? 1 : s == "becken" ? 2 : 255;
  return role != 255;
}

void setup() {
  pinMode(pin::HOLD, OUTPUT);
  digitalWrite(pin::HOLD, HIGH); // sonst schaltet sich das Gerät auf Akku sofort wieder aus
  pinMode(pin::BUTTON, INPUT_PULLUP);
  Serial.begin(115200);
  boot = esp_random();
  SPI.begin(pin::SD_CLK, pin::SD_MISO, pin::SD_MOSI, pin::SD_CS);
  if (!SD.begin(pin::SD_CS, SPI, 20000000)) fail(2, "Keine microSD-Karte (FAT32)");
  if (!readRole()) fail(3, "rolle.txt fehlt: motorrad, ruecken oder becken");
  Wire.begin(pin::SDA_, pin::SCL_, 400000);
  if (imu.beginI2C(0x69, Wire) != BMI2_OK) fail(5, "Bewegungssensor antwortet nicht");
  // Motordrehzahl liegt bei 200 Hz. OSR4 lässt nur etwa 20 Hz durch, sonst spiegelt sie sich in die Messung.
  bmi2_sens_config a = {}, g = {};
  a.type = BMI2_ACCEL;
  a.cfg.acc = {BMI2_ACC_ODR_200HZ, BMI2_ACC_OSR4_AVG1, BMI2_PERF_OPT_MODE, BMI2_ACC_RANGE_16G};
  g.type = BMI2_GYRO;
  g.cfg.gyr.odr = BMI2_GYR_ODR_200HZ;
  g.cfg.gyr.range = BMI2_GYR_RANGE_2000;
  g.cfg.gyr.bwp = BMI2_GYR_OSR4_MODE;
  g.cfg.gyr.filter_perf = BMI2_PERF_OPT_MODE;
  g.cfg.gyr.noise_perf = BMI2_PERF_OPT_MODE;
  if (imu.setConfig(a) != BMI2_OK || imu.setConfig(g) != BMI2_OK) fail(5, "Messbereich laesst sich nicht setzen");
  full = xQueueCreate(24, sizeof(Block *));
  empty = xQueueCreate(24, sizeof(Block *));
  for (auto &b : pool) { Block *p = &b; xQueueSend(empty, &p, 0); }
  xTaskCreatePinnedToCore(sample, "messen", 4096, nullptr, 10, nullptr, 1);
  radio(true);
  beep(role + 1);
}

void loop() {
  static uint32_t down = 0, beacon = 0, finishing = 0, unsaved = 0;
  static bool told = false, fired = false;
  // Kurz drücken: Motorradsensor startet alle. 2 s halten: Aufnahme beenden, sonst ausschalten.
  const uint32_t now = millis();
  const bool pressed = digitalRead(pin::BUTTON) == LOW;
  bool tap = false, held = false;
  if (pressed) { if (!down) down = now; if (!fired && now - down > 2000) held = fired = true; }
  else { tap = down && !fired && now - down > 40; down = 0; fired = false; }

  if (state != State::Recording && role == 0 && now - beacon > 50) { sendBeacon(false); beacon = now; }
  int64_t offset; bool start; uint32_t id, from;

  if (state == State::Ready) {
    const bool ok = synced(offset, start, id, from);
    if (ok && !told && role != 0) { told = true; beep(2, 4000); } // Uhr abgeglichen
    if (held) return powerOff();
    if (role == 0 && tap) {
      session = esp_random();
      for (int i = 0; i < 100; i++) { sendBeacon(true); delay(20); }
      startRecording(0);
    } else if (role != 0 && ok && start) {
      session = id;
      master = from;
      startRecording(offset);
    } else if (tap) beep(1, 700, 250); // nur der Motorradsensor startet
  } else if (state == State::Recording) {
    Block *b;
    while (xQueueReceive(full, &b, pdMS_TO_TICKS(5)) == pdTRUE) {
      const bool ok = writeBlock(*b, DATA);
      xQueueSend(empty, &b, 0);
      if (!ok) { sampling = false; file.close(); fail(4, "Karte nimmt nichts mehr an"); }
      if (++unsaved >= 20) { file.flush(); unsaved = 0; }
    }
    if (held) {
      sampling = false;
      delay(50);
      while (xQueueReceive(full, &b, 0) == pdTRUE) { writeBlock(*b, DATA); xQueueSend(empty, &b, 0); }
      file.flush();
      radio(true);
      finishing = now;
      state = State::Finishing;
      beep(overrun ? 6 : 2, 2000);
    }
  } else {
    // Zweiter Abgleich gleicht aus, dass die Uhren während der Fahrt auseinanderlaufen.
    const bool ok = synced(offset, start, id, from) && (role == 0 || from == master);
    if (ok) writeSync(offset);
    if (ok || held || now - finishing > 600000) {
      file.close();
      state = State::Ready;
      told = true;
      beep(3, 4000);
    }
  }
  delay(2);
}
