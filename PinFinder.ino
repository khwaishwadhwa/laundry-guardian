/*
  PinFinder - finds which Arduino pin each LED / buzzer is connected to.
  Turns pins D2 to D8 ON one by one (2 seconds each, 1 second gap), forever.
  Watch the board and note: "pin D? -> red LED / green LED / yellow LED / buzzer".
  Serial Monitor (9600) also prints which pin is ON.
*/
void setup() {
  Serial.begin(9600);
  for (byte p = 2; p <= 8; p++) pinMode(p, OUTPUT);
}

void loop() {
  for (byte p = 2; p <= 8; p++) {
    Serial.print("ON: pin D"); Serial.println(p);
    digitalWrite(p, HIGH);
    delay(2000);
    digitalWrite(p, LOW);
    delay(1000);
  }
  Serial.println("--- again ---");
}
