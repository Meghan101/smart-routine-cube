/*
 * Smart Routine Cube - ESP32 firmware
 *
 * Works out which side of the cube is up, shows the running task on the OLED,
 * and reports to the cloud over Wi-Fi. Works on any network with internet access.
 *
 *   OLED SSD1306   SDA 21, SCL 22   (I2C bus 0, address 0x3C)
 *   MPU6050        SDA 18, SCL 19   (I2C bus 1, address 0x68)
 *   LDR            GPIO 34          (3.3V - LDR - GPIO 34 - 10k - GND)
 *   Vibration      GPIO 25          (through an NPN transistor)
 *
 * Board package: esp32 by Espressif, version 4 or newer
 * Libraries: Adafruit SSD1306, Adafruit GFX, ArduinoJson 7
 */
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <ArduinoJson.h>
#include <HTTPClient.h>
#include <NetworkClientSecure.h>
#include <WiFi.h>
#include <Wire.h>
#include <math.h>

#if ESP_ARDUINO_VERSION < ESP_ARDUINO_VERSION_VAL(4, 0, 0)
#error "Update the esp32 board package to version 4 or newer (Tools > Board > Boards Manager)"
#endif

// ---- Fill these in ----
const char* WIFI_SSID     = "YOUR_WIFI_SSID";      // 2.4 GHz network
const char* WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";
const char* CLOUD_URL     = "https://YOUR_PROJECT.supabase.co";
const char* CLOUD_KEY     = "YOUR_PUBLISHABLE_KEY";
const char* CUBE_KEY      = "YOUR_CUBE_KEY";       // made on the dashboard's Firmware tab; keep it secret
// -----------------------

const int OLED_SDA = 21, OLED_SCL = 22;
const int MPU_SDA = 18, MPU_SCL = 19;
const int LDR_PIN = 34, MOTOR_PIN = 25;
const uint8_t OLED_ADDR = 0x3C, MPU_ADDR = 0x68;

const uint32_t SAMPLE_MS = 50;        // 20 readings a second, same as the simulator
const uint32_t RETRY_MS = 5000;       // while the cloud can't be reached
const uint32_t DRAW_MS = 250;

enum Face { TOP, RIGHT, BOTTOM, LEFT, FRONT, BACK, FACE_COUNT, NO_FACE = -1 };
const char* FACE_NAMES[FACE_COUNT] = { "TOP", "RIGHT", "BOTTOM", "LEFT", "FRONT", "BACK" };
const int TASK_COUNT = 4;             // TOP..LEFT track time, FRONT = sleep, BACK = dashboard

struct Trigger { int axis; float sign; float threshold; };
struct Task { char name[41]; int goal; int today; };

// Defaults until the cloud sends the saved settings. Matches shared/defaults.ts.
Trigger triggers[FACE_COUNT] = {
  { 2, 1, 0.75 }, { 0, 1, 0.75 }, { 2, -1, 0.75 }, { 0, -1, 0.75 }, { 1, 1, 0.75 }, { 1, -1, 0.75 },
};
float offsets[3] = { 0, 0, 0 };
float alpha = 0.15;
uint32_t holdMs = 600;
int screenMode = -1;                  // -1 = follow the cube, otherwise a fixed angle
Task tasks[TASK_COUNT] = { { "Deep Work", 180, 0 }, { "Study", 120, 0 }, { "Rest", 60, 0 }, { "Planning", 45, 0 } };

Adafruit_SSD1306 display(128, 64, &Wire, -1);

float raw[3] = { 0, 0, 1 }, filtered[3] = { 0, 0, 1 };
int face = NO_FACE, candidate = NO_FACE;
uint32_t candidateSince = 0, faceSince = 0, elapsedBase = 0;
float lux = 200;
int configVersion = -1;
bool cloudOk = false;
uint32_t motorOffAt = 0;

// Talking to the cloud can take a second or more, so it runs on the ESP32's other core and
// never holds up the sensor or the screen. Hold `lock` while using anything declared above.
SemaphoreHandle_t lock;
TaskHandle_t cloudTask;

// ---------- Sensor ----------

void writeMpu(uint8_t reg, uint8_t value) {
  Wire1.beginTransmission(MPU_ADDR);
  Wire1.write(reg);
  Wire1.write(value);
  Wire1.endTransmission();
}

bool readMpu() {
  Wire1.beginTransmission(MPU_ADDR);
  Wire1.write(0x3B);                  // first accelerometer register
  if (Wire1.endTransmission(false) != 0) return false;
  if (Wire1.requestFrom((int)MPU_ADDR, 6) != 6) return false;
  for (int i = 0; i < 3; i++) {
    int high = Wire1.read();
    int low = Wire1.read();
    raw[i] = (int16_t)((high << 8) | low) / 16384.0f;   // +/-2g range
  }
  return true;
}

int matchFace() {
  int best = NO_FACE;
  float bestG = 0;
  for (int f = 0; f < FACE_COUNT; f++) {
    float g = filtered[triggers[f].axis] * triggers[f].sign;
    if (g >= triggers[f].threshold && g > bestG) { best = f; bestG = g; }
  }
  return best;
}

// Offset, low-pass filter, then a steady hold before switching. Matches shared/orientation.ts.
void updateFace(uint32_t now) {
  for (int i = 0; i < 3; i++) filtered[i] += alpha * (raw[i] - offsets[i] - filtered[i]);
  int match = matchFace();
  if (match == NO_FACE || match == face) { candidate = NO_FACE; return; }
  if (match != candidate) { candidate = match; candidateSince = now; return; }
  if (now - candidateSince < holdMs) return;
  face = match;
  candidate = NO_FACE;
  faceSince = now;
  elapsedBase = 0;
  xTaskNotifyGive(cloudTask);         // report the change now instead of waiting
  buzz(60);
}

void updateLight() {
  int reading = constrain(analogRead(LDR_PIN), 1, 4094);
  float ldrKiloOhms = 10.0f * (4095.0f / reading - 1.0f);
  float now = min(2000.0f, 500.0f / max(ldrKiloOhms, 0.01f));   // rough estimate for a GL5528
  lux += 0.1f * (now - lux);
}

void buzz(uint32_t ms) {
  digitalWrite(MOTOR_PIN, HIGH);
  motorOffAt = millis() + ms;
}

// ---------- Cloud ----------

void applyConfig(JsonObject config) {
  JsonObject cal = config["calibration"];
  const char* axes[3] = { "x", "y", "z" };
  for (int i = 0; i < 3; i++) offsets[i] = cal["offset"][axes[i]] | 0.0f;
  alpha = cal["alpha"] | 0.15f;
  holdMs = cal["holdMs"] | 600;
  screenMode = cal["screen"].is<int>() ? cal["screen"].as<int>() : -1;
  for (int f = 0; f < FACE_COUNT; f++) {
    JsonObject t = cal["map"][FACE_NAMES[f]];
    const char* axis = t["axis"] | "z";
    triggers[f].axis = constrain(axis[0] - 'x', 0, 2);
    triggers[f].sign = t["sign"] | 1;
    triggers[f].threshold = t["threshold"] | 0.75f;
  }
  for (int f = 0; f < TASK_COUNT; f++) {
    JsonObject t = config["tasks"][FACE_NAMES[f]];
    strlcpy(tasks[f].name, t["name"] | FACE_NAMES[f], sizeof(tasks[f].name));
    tasks[f].goal = t["goal"] | 0;
  }
}

// Sends one reading and applies the answer. Returns how long to wait before the next one.
uint32_t report(HTTPClient& http, NetworkClientSecure& client) {
  char body[420];
  xSemaphoreTake(lock, portMAX_DELAY);
  int sentFace = face;
  snprintf(body, sizeof(body),
    "{\"p_key\":\"%s\",\"p_report\":{\"face\":\"%s\",\"raw\":[%.3f,%.3f,%.3f],\"filtered\":[%.3f,%.3f,%.3f],"
    "\"lux\":%.0f,\"rssi\":%d,\"version\":%d}}",
    CUBE_KEY, FACE_NAMES[sentFace], raw[0], raw[1], raw[2], filtered[0], filtered[1], filtered[2],
    lux, (int)constrain((int)WiFi.RSSI(), -127, 0), configVersion);
  xSemaphoreGive(lock);

  http.begin(client, String(CLOUD_URL) + "/rest/v1/rpc/device_report");
  http.addHeader("Content-Type", "application/json");
  http.addHeader("apikey", CLOUD_KEY);
  int status = http.POST(body);
  JsonDocument doc;
  bool ok = status == 200 && !deserializeJson(doc, http.getString());
  http.end();                         // keeps the connection open for the next report
  if (status == 401) Serial.println("The cloud refused the keys: check CLOUD_KEY and CUBE_KEY");
  else if (!ok) Serial.printf("Cloud not reachable (%d)\n", status);

  xSemaphoreTake(lock, portMAX_DELAY);
  cloudOk = ok;
  if (ok) {
    if (doc["config"].is<JsonObject>()) applyConfig(doc["config"]);
    configVersion = doc["version"] | configVersion;
    for (int f = 0; f < TASK_COUNT; f++) tasks[f].today = doc["today"][FACE_NAMES[f]] | 0;
    if (face == sentFace) {           // otherwise the cube was turned while waiting for the answer
      elapsedBase = doc["elapsed"] | 0;
      faceSince = millis();
    }
    if (doc["buzz"] | false) buzz(400);
  }
  xSemaphoreGive(lock);
  return ok ? constrain(doc["every"] | 10000, 1000, 15000) : RETRY_MS;
}

void runCloud(void*) {
  NetworkClientSecure client;
  HTTPClient http;
  client.useBuiltinCACertBundle();    // checks that it really is the cloud answering
  http.setReuse(true);
  http.setConnectTimeout(8000);
  http.setTimeout(8000);
  uint32_t wait = 1000;
  for (;;) {
    ulTaskNotifyTake(pdTRUE, pdMS_TO_TICKS(wait));   // a side change ends the wait early
    wait = face != NO_FACE && WiFi.status() == WL_CONNECTED ? report(http, client) : 1000;
  }
}

// ---------- Screen ----------

void formatTimer(char* out, size_t size, uint32_t s) {
  if (s >= 3600) snprintf(out, size, "%luh %02lum", (unsigned long)(s / 3600), (unsigned long)(s % 3600 / 60));
  else snprintf(out, size, "%lum %02lus", (unsigned long)(s / 60), (unsigned long)(s % 60));
}

void printCentered(const char* text, int y, int size) {
  int width = strlen(text) * 6 * size;
  display.setTextSize(size);
  display.setCursor(max(0, (display.width() - width) / 2), y);
  display.print(text);
}

void drawTask(uint32_t now) {
  const Task& task = tasks[face];
  bool tall = display.height() > display.width();
  int columns = display.width() / 6, split = strlen(task.name);
  char line[24], timer[16];

  if (tall && split > columns) {      // two short lines, broken at a space where possible
    split = columns;
    for (int i = columns; i > 0; i--) if (task.name[i] == ' ') { split = i; break; }
    const char* rest = task.name + split + (task.name[split] == ' ' ? 1 : 0);
    strlcpy(line, rest, columns + 1);
    printCentered(line, 22, 1);
  }
  strlcpy(line, task.name, min(split, columns) + 1);
  printCentered(line, tall ? 10 : 4, 1);

  formatTimer(timer, sizeof(timer), elapsedBase + (now - faceSince) / 1000);
  printCentered(timer, tall ? 52 : 22, tall ? 1 : 2);

  int y = display.height() - 18, w = display.width() - 8;
  if (task.goal > 0) {
    display.drawRect(4, y, w, 5, SSD1306_WHITE);
    display.fillRect(4, y, w * min(task.today, task.goal) / task.goal, 5, SSD1306_WHITE);
    snprintf(line, sizeof(line), tall ? "%d/%dm" : "%d of %d min", task.today, task.goal);
    printCentered(line, y + 9, 1);
  }
}

void drawDashboard() {
  display.setTextSize(1);
  for (int f = 0; f < TASK_COUNT; f++) {
    char name[13], minutes[10];
    strlcpy(name, tasks[f].name, sizeof(name));
    snprintf(minutes, sizeof(minutes), "%d/%dm", tasks[f].today, tasks[f].goal);
    display.setCursor(0, 4 + f * 16);
    display.print(name);
    display.setCursor(128 - (int)strlen(minutes) * 6, 4 + f * 16);
    display.print(minutes);
  }
}

void draw(uint32_t now) {
  display.clearDisplay();
  if (face == FRONT) {                // screen down: go dark
    display.display();
    display.ssd1306_command(SSD1306_DISPLAYOFF);
    return;
  }
  display.ssd1306_command(SSD1306_DISPLAYON);
  int brightness = constrain((int)(lux / 500 * 100), 20, 100);
  display.ssd1306_command(SSD1306_SETCONTRAST);
  display.ssd1306_command(brightness * 255 / 100);

  int rotation = screenMode >= 0 ? screenMode / 90 : (face >= TOP && face <= LEFT ? face : 0);
  if (face == BACK && rotation % 2) rotation = 0;   // the dashboard needs the full width
  display.setRotation(rotation);
  display.setTextColor(SSD1306_WHITE);
  if (face == NO_FACE) printCentered("Set me down", 28, 1);
  else if (face == BACK) drawDashboard();
  else drawTask(now);
  if (!cloudOk) display.fillCircle(display.width() - 3, 2, 2, SSD1306_WHITE);   // dot = offline
  display.display();
}

// ---------- Main ----------

void setup() {
  Serial.begin(115200);
  pinMode(MOTOR_PIN, OUTPUT);
  digitalWrite(MOTOR_PIN, LOW);
  Wire.begin(OLED_SDA, OLED_SCL, 400000);
  Wire1.begin(MPU_SDA, MPU_SCL, 400000);
  if (!display.begin(SSD1306_SWITCHCAPVCC, OLED_ADDR)) Serial.println("OLED not found: check SDA 21 / SCL 22");
  writeMpu(0x6B, 0x00);               // wake up
  writeMpu(0x1A, 0x03);               // built-in 44 Hz filter
  if (!readMpu()) Serial.println("MPU6050 not found: check SDA 18 / SCL 19");
  for (int i = 0; i < 3; i++) filtered[i] = raw[i];
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  lock = xSemaphoreCreateMutex();
  xTaskCreatePinnedToCore(runCloud, "cloud", 12288, nullptr, 1, &cloudTask, 0);
}

void loop() {
  static uint32_t lastSample = 0, lastDraw = 0;
  uint32_t now = millis();

  xSemaphoreTake(lock, portMAX_DELAY);
  if (now - lastSample >= SAMPLE_MS) {
    lastSample = now;
    if (readMpu()) updateFace(now);
    updateLight();
  }
  if (motorOffAt && (int32_t)(now - motorOffAt) >= 0) {
    digitalWrite(MOTOR_PIN, LOW);
    motorOffAt = 0;
  }
  if (WiFi.status() != WL_CONNECTED) cloudOk = false;
  if (now - lastDraw >= DRAW_MS) {
    lastDraw = now;
    draw(millis());
  }
  xSemaphoreGive(lock);
  delay(5);
}
