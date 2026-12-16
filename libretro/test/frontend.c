// Mini RetroArch para teste: carrega o núcleo compilado, roda N quadros e imprime o resumo da imagem e do som.
// uso: frontend <nucleo> <pasta system> <rom> <quadros>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <windows.h>
#include "../src/libretro.h"

static uint32_t hv = 2166136261u, ha = 2166136261u;
static const char *sysdir;
static int frame, messages, hashing = 1;
static void mix(uint32_t *h, uint32_t v) { *h = (*h ^ v) * 16777619u; }

static bool RETRO_CALLCONV env(unsigned cmd, void *data) {
  switch (cmd) {
    case RETRO_ENVIRONMENT_GET_SYSTEM_DIRECTORY: *(const char **)data = sysdir; return true;
    case RETRO_ENVIRONMENT_SET_PIXEL_FORMAT: return true;
    case RETRO_ENVIRONMENT_SET_MESSAGE: messages++; return true;
    default: return false;
  }
}
static void RETRO_CALLCONV video(const void *d, unsigned w, unsigned h, size_t pitch) {
  if (!hashing) return;
  const uint32_t *p = d; mix(&hv, h);
  for (unsigned y = 0; y < h; y++, p += pitch / 4) for (unsigned x = 0; x < w; x++) mix(&hv, p[x]);
}
static size_t RETRO_CALLCONV audio(const int16_t *d, size_t n) { if (hashing) for (size_t i = 0; i < n; i++) mix(&ha, (uint16_t)d[i * 2]); return n; }
static void RETRO_CALLCONV sample(int16_t l, int16_t r) { (void)l; (void)r; }
static void RETRO_CALLCONV poll(void) {}
static int16_t RETRO_CALLCONV input(unsigned port, unsigned dev, unsigned idx, unsigned id) {
  (void)dev; (void)idx;
  return port == 0 && id == RETRO_DEVICE_ID_JOYPAD_B && frame > 700 && frame % 120 < 8;
}
#define GET(name) __typeof__(&name) p_##name = (__typeof__(&name))(void *)GetProcAddress(lib, #name); if (!p_##name) { puts("falta " #name); return 2; }

int main(int argc, char **argv) {
  if (argc < 5) return 1;
  HMODULE lib = LoadLibraryA(argv[1]); if (!lib) { puts("nao carregou"); return 2; }
  GET(retro_set_environment) GET(retro_set_video_refresh) GET(retro_set_audio_sample) GET(retro_set_audio_sample_batch)
  GET(retro_set_input_poll) GET(retro_set_input_state) GET(retro_init) GET(retro_load_game) GET(retro_run)
  GET(retro_serialize_size) GET(retro_serialize) GET(retro_unserialize) GET(retro_unload_game) GET(retro_deinit)
  sysdir = argv[2];
  FILE *f = fopen(argv[3], "rb"); if (!f) return 3;
  static uint8_t rom[4 << 20]; size_t n = fread(rom, 1, sizeof rom, f); fclose(f);
  p_retro_set_environment(env); p_retro_set_video_refresh(video); p_retro_set_audio_sample(sample);
  p_retro_set_audio_sample_batch(audio); p_retro_set_input_poll(poll); p_retro_set_input_state(input); p_retro_init();
  struct retro_game_info g = { argv[3], rom, n, NULL };
  if (!p_retro_load_game(&g)) { puts("recusado"); return 4; }
  int total = atoi(argv[4]); size_t ss = p_retro_serialize_size(); void *state = malloc(ss);
  LARGE_INTEGER a, b, q; QueryPerformanceFrequency(&q); QueryPerformanceCounter(&a);
  for (frame = 1; frame <= total; frame++) {
    p_retro_run();
    if (frame == total / 2) {  // salvar, avançar 60 quadros e restaurar não pode mudar o resultado
      p_retro_serialize(state, ss); hashing = 0;
      for (int i = 0; i < 60; i++) p_retro_run();
      if (!p_retro_unserialize(state, ss)) puts("falha no estado");
      hashing = 1;
    }
  }
  QueryPerformanceCounter(&b);
  printf("%08x %08x msgs=%d fps=%.0f\n", hv, ha, messages, (total + 60) / ((double)(b.QuadPart - a.QuadPart) / q.QuadPart));
  p_retro_unload_game(); p_retro_deinit();
  return 0;
}
