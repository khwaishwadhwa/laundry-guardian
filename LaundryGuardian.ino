/*
  Laundry Guardian - Arduino Uno firmware (v2: auto-detects LCD address, checks RC522)
  Libraries (Sketch > Include Library > Manage Libraries):
    1. MFRC522 by GithubCommunity
    2. LiquidCrystal I2C by Frank de Brabander
  Board: Arduino Uno | Baud: 9600
  Flow: tag scanned -> "SCAN:<UID>" sent over USB -> server replies "RES:<R/Y/G>|line1|line2"
  Lines starting with INFO: are only for the Serial Monitor; the server ignores them.
*/
#include <SPI.h>
#include <MFRC522.h>
#include <Wire.h>
#include <LiquidCrystal_I2C.h>

#define SS_PIN 10
#define RST_PIN 9
// Pins as in the project report (viva diagram): Red D3, Yellow D4, Green D5, Buzzer D6.
const byte LED_R = 3, LED_Y = 4, LED_G = 5, BUZ = 6;

MFRC522 rfid(SS_PIN, RST_PIN);
LiquidCrystal_I2C *lcd = nullptr;
bool lcdOk = false;

byte findLcd() {
  const byte tries[2] = {0x27, 0x3F};
  for (byte i = 0; i < 2; i++) {
    Wire.beginTransmission(tries[i]);
    if (Wire.endTransmission() == 0) return tries[i];
  }
  return 0;
}

void show(String a, String b) {
  if (!lcdOk) return;
  lcd->clear();
  lcd->setCursor(0, 0); lcd->print(a.substring(0, 16));
  lcd->setCursor(0, 1); lcd->print(b.substring(0, 16));
}
void leds(char c) {
  digitalWrite(LED_R, c == 'R'); digitalWrite(LED_Y, c == 'Y'); digitalWrite(LED_G, c == 'G');
}
void beep(int n, int ms) {
  for (int i = 0; i < n; i++) { digitalWrite(BUZ, HIGH); delay(ms); digitalWrite(BUZ, LOW); delay(90); }
}
void idle() { leds(' '); show("Laundry Guardian", "Scan your bag"); }

void pinModes() {
  pinMode(LED_R, OUTPUT); pinMode(LED_Y, OUTPUT); pinMode(LED_G, OUTPUT); pinMode(BUZ, OUTPUT);
}

void setup() {
  Serial.begin(9600);
  pinModes();
  Wire.begin();

  byte addr = findLcd();
  if (addr) {
    lcd = new LiquidCrystal_I2C(addr, 16, 2);
    lcd->init(); lcd->backlight();
    lcdOk = true;
    Serial.print("INFO:LCD found at 0x"); Serial.println(addr, HEX);
  } else {
    Serial.println("INFO:LCD NOT found - check SDA(A4) SCL(A5) VCC GND");
  }

  SPI.begin();
  rfid.PCD_Init();
  delay(50);
  byte v = rfid.PCD_ReadRegister(MFRC522::VersionReg);
  Serial.print("INFO:RC522 version 0x"); Serial.println(v, HEX);
  if (v == 0x00 || v == 0xFF) {
    show("RFID ERROR", "Check wires");
    leds('R'); beep(3, 150); delay(2500);
  } else {
    show("RFID OK", "Starting...");
    delay(800);
  }

  leds('R'); delay(200); leds('Y'); delay(200); leds('G'); delay(200);   // LED self-test
  beep(1, 100);                                                          // buzzer self-test
  idle();
}

void loop() {
  if (!rfid.PICC_IsNewCardPresent() || !rfid.PICC_ReadCardSerial()) return;

  String uid = "";
  for (byte i = 0; i < rfid.uid.size; i++) {
    if (rfid.uid.uidByte[i] < 16) uid += "0";
    uid += String(rfid.uid.uidByte[i], HEX);
  }
  uid.toUpperCase();

  Serial.println("SCAN:" + uid);
  show("Checking...", uid);

  Serial.setTimeout(6000);   // online server can take a few seconds to answer
  String r = Serial.readStringUntil('\n');
  r.trim();

  if (r.startsWith("RES:")) {
    char led = r.charAt(4);
    int a = r.indexOf('|'), b = r.indexOf('|', a + 1);
    show(r.substring(a + 1, b), r.substring(b + 1));
    leds(led);
    if (led == 'R') beep(3, 150); else beep(1, led == 'G' ? 400 : 120);
  } else {
    show("Server offline", "Open the app");
    leds('R'); beep(2, 150);
  }
  rfid.PICC_HaltA(); rfid.PCD_StopCrypto1();
  delay(2500);
  idle();
}
