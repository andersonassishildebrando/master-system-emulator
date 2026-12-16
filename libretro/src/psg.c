// PSG SN76489 integrado ao VDP (3 tons + ruído)
#include <math.h>
#include <string.h>
#include "sms.h"

#define psg (sms.psg)

float sms_audio[SMS_MAX_SAMPLES];
int sms_audio_len;
static float VOL[16];

void psg_init(void) {
  for (int i = 0; i < 15; i++) VOL[i] = (float)(0.2 * pow(10.0, -i / 10.0));
  VOL[15] = 0;
}

void psg_reset(void) {
  memset(&psg, 0, sizeof psg);
  for (int i = 0; i < 4; i++) { psg.vol[i] = 15; psg.out[i] = 1; }
  psg.lfsr = 0x8000;
  sms_audio_len = 0;
}

void psg_write(int v, int64_t now) {
  psg_run(now);
  if (v & 0x80) psg.latch = (v >> 4) & 7;
  int ch = psg.latch >> 1;
  if (psg.latch & 1) psg.vol[ch] = v & 15;
  else if (ch == 3) { psg.noise = v & 7; psg.lfsr = 0x8000; }
  else if (v & 0x80) psg.tone[ch] = (psg.tone[ch] & 0x3f0) | (v & 15);
  else psg.tone[ch] = (psg.tone[ch] & 15) | ((v & 0x3f) << 4);
}

// Avança até o ciclo `now` da CPU.
void psg_run(int64_t now) {
  const double ticks_per_sample = SMS_CPU_CLOCK / 16.0 / SMS_SAMPLE_RATE;
  while (psg.time + 16 <= now) {
    psg.time += 16;
    double s = 0;
    for (int i = 0; i < 3; i++) {
      if (psg.tone[i] < 2) psg.out[i] = 1;  // nível constante: usado para voz digitalizada
      else if (--psg.cnt[i] <= 0) { psg.cnt[i] = psg.tone[i]; psg.out[i] ^= 1; }
      if (psg.out[i]) s += VOL[psg.vol[i]];
    }
    if (--psg.cnt[3] <= 0) {
      int m = psg.noise & 3;
      psg.cnt[3] = m < 3 ? 16 << m : psg.tone[2] ? psg.tone[2] : 1;
      psg.out[3] ^= 1;
      if (psg.out[3]) {
        int l = psg.lfsr, fb = psg.noise & 4 ? (l ^ (l >> 3)) & 1 : l & 1;
        psg.lfsr = (l >> 1) | (fb << 15);
      }
    }
    if (psg.lfsr & 1) s += VOL[psg.vol[3]];
    psg.acc += s; psg.n++;
    if (++psg.phase >= ticks_per_sample) {
      psg.phase -= ticks_per_sample;
      double x = psg.acc / psg.n; psg.acc = 0; psg.n = 0;
      psg.last_out = x - psg.last_in + 0.996 * psg.last_out; psg.last_in = x;  // remove o nível DC
      if (sms_audio_len < SMS_MAX_SAMPLES) sms_audio[sms_audio_len++] = (float)psg.last_out;
    }
  }
}
