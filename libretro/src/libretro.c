// Ligação do emulador com o RetroArch (API libretro)
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "libretro.h"
#include "sms.h"

#define STATE_MAGIC 0x31534d53u  // "SMS1"

static retro_environment_t env;
static retro_video_refresh_t video;
static retro_audio_sample_batch_t audio;
static retro_input_poll_t poll_input;
static retro_input_state_t input;

static uint8_t *rom, *bios;
static size_t bios_size;
static bool opening = true, pause_held;

void retro_set_environment(retro_environment_t cb) {
  env = cb;
  static const struct retro_variable vars[] = {
    { "smsbios_opening", "Abertura da BIOS antes do jogo; ligada|desligada" },
    { NULL, NULL },
  };
  env(RETRO_ENVIRONMENT_SET_VARIABLES, (void *)vars);
}
void retro_set_video_refresh(retro_video_refresh_t cb) { video = cb; }
void retro_set_audio_sample(retro_audio_sample_t cb) { (void)cb; }
void retro_set_audio_sample_batch(retro_audio_sample_batch_t cb) { audio = cb; }
void retro_set_input_poll(retro_input_poll_t cb) { poll_input = cb; }
void retro_set_input_state(retro_input_state_t cb) { input = cb; }

unsigned retro_api_version(void) { return RETRO_API_VERSION; }
void retro_init(void) {}
void retro_deinit(void) {}
void retro_set_controller_port_device(unsigned port, unsigned device) { (void)port; (void)device; }

void retro_get_system_info(struct retro_system_info *info) {
  memset(info, 0, sizeof *info);
  info->library_name = "Master System BIOS";
  info->library_version = "1.0";
  info->valid_extensions = "sms|sg|bin";
}

void retro_get_system_av_info(struct retro_system_av_info *info) {
  memset(info, 0, sizeof *info);
  info->geometry.base_width = info->geometry.max_width = 256;
  info->geometry.base_height = 192;
  info->geometry.max_height = 240;
  info->geometry.aspect_ratio = 4.0f / 3.0f;
  info->timing.fps = SMS_FPS;
  info->timing.sample_rate = SMS_SAMPLE_RATE;
}

static void read_options(void) {
  struct retro_variable v = { "smsbios_opening", NULL };
  if (env(RETRO_ENVIRONMENT_GET_VARIABLE, &v) && v.value) opening = strcmp(v.value, "desligada") != 0;
}

// Procura a BIOS na pasta "system" do RetroArch (no Recalbox: share/bios).
static void load_bios(void) {
  static const char *names[] = { "SMS_us_1.3.sms", "mastersystem/SMS_us_1.3.sms", "bios_U.sms" };
  const char *dir = NULL;
  if (!env(RETRO_ENVIRONMENT_GET_SYSTEM_DIRECTORY, &dir) || !dir) return;
  for (size_t i = 0; i < sizeof names / sizeof *names && !bios; i++) {
    char path[4096];
    snprintf(path, sizeof path, "%s/%s", dir, names[i]);
    FILE *f = fopen(path, "rb");
    if (!f) continue;
    uint8_t *data = malloc(0x40000);
    size_t n = data ? fread(data, 1, 0x40000, f) : 0;
    fclose(f);
    if (n >= 0x2000) { bios = data; bios_size = n; } else free(data);
  }
}

bool retro_load_game(const struct retro_game_info *game) {
  if (!game || !game->data || game->size < 0x400) return false;
  enum retro_pixel_format fmt = RETRO_PIXEL_FORMAT_XRGB8888;
  if (!env(RETRO_ENVIRONMENT_SET_PIXEL_FORMAT, &fmt)) return false;

  static const struct retro_input_descriptor desc[] = {
#define PAD(p) \
    { p, RETRO_DEVICE_JOYPAD, 0, RETRO_DEVICE_ID_JOYPAD_UP, "Cima" }, \
    { p, RETRO_DEVICE_JOYPAD, 0, RETRO_DEVICE_ID_JOYPAD_DOWN, "Baixo" }, \
    { p, RETRO_DEVICE_JOYPAD, 0, RETRO_DEVICE_ID_JOYPAD_LEFT, "Esquerda" }, \
    { p, RETRO_DEVICE_JOYPAD, 0, RETRO_DEVICE_ID_JOYPAD_RIGHT, "Direita" }, \
    { p, RETRO_DEVICE_JOYPAD, 0, RETRO_DEVICE_ID_JOYPAD_B, "Botao 1 / Iniciar" }, \
    { p, RETRO_DEVICE_JOYPAD, 0, RETRO_DEVICE_ID_JOYPAD_A, "Botao 2" }
    PAD(0), { 0, RETRO_DEVICE_JOYPAD, 0, RETRO_DEVICE_ID_JOYPAD_START, "Pause do console" },
    PAD(1), { 0 },
  };
  env(RETRO_ENVIRONMENT_SET_INPUT_DESCRIPTORS, (void *)desc);

  rom = malloc(game->size);
  if (!rom) return false;
  memcpy(rom, game->data, game->size);
  load_bios();
  read_options();
  if (!bios) {
    struct retro_message msg = { "BIOS SMS_us_1.3.sms nao encontrada na pasta system: iniciando sem a abertura", 300 };
    env(RETRO_ENVIRONMENT_SET_MESSAGE, &msg);
  }
  const char *ext = game->path ? strrchr(game->path, '.') : NULL;
  bool sg = ext && (ext[1] | 32) == 's' && (ext[2] | 32) == 'g' && !ext[3];
  sms_insert(rom, game->size, bios, bios_size, sg);
  if (!opening) sms_power_on(true);
  return true;
}

void retro_unload_game(void) {
  free(rom); free(bios);
  rom = bios = NULL; bios_size = 0;
}
bool retro_load_game_special(unsigned t, const struct retro_game_info *i, size_t n) { (void)t; (void)i; (void)n; return false; }
void retro_reset(void) { sms_power_on(!opening); }
unsigned retro_get_region(void) { return RETRO_REGION_NTSC; }

static int read_pad(unsigned port) {
  static const struct { uint8_t id, bit; } map[] = {
    { RETRO_DEVICE_ID_JOYPAD_UP, PAD_UP }, { RETRO_DEVICE_ID_JOYPAD_DOWN, PAD_DOWN },
    { RETRO_DEVICE_ID_JOYPAD_LEFT, PAD_LEFT }, { RETRO_DEVICE_ID_JOYPAD_RIGHT, PAD_RIGHT },
    { RETRO_DEVICE_ID_JOYPAD_B, PAD_B1 }, { RETRO_DEVICE_ID_JOYPAD_A, PAD_B2 },
  };
  int v = 0;
  for (size_t i = 0; i < sizeof map / sizeof *map; i++)
    if (input(port, RETRO_DEVICE_JOYPAD, 0, map[i].id)) v |= map[i].bit;
  return v;
}

void retro_run(void) {
  bool changed = false;
  if (env(RETRO_ENVIRONMENT_GET_VARIABLE_UPDATE, &changed) && changed) read_options();

  poll_input();
  sms_pad[0] = read_pad(0);
  sms_pad[1] = read_pad(1);
  bool pause = input(0, RETRO_DEVICE_JOYPAD, 0, RETRO_DEVICE_ID_JOYPAD_START) != 0;
  if (pause && !pause_held) sms.cpu.nmi_pending = true;
  pause_held = pause;

  sms_frame();
  video(sms_fb, 256, vdp_height(), 256 * sizeof *sms_fb);

  static int16_t out[SMS_MAX_SAMPLES * 2];
  for (int i = 0; i < sms_audio_len; i++) {
    float s = sms_audio[i] * 32767.0f;
    s = s > 32767 ? 32767 : s < -32768 ? -32768 : s;
    out[i * 2] = out[i * 2 + 1] = (int16_t)s;
  }
  if (sms_audio_len) audio(out, sms_audio_len);
}

// Estado salvo: identificação + tamanho + o console inteiro.
size_t retro_serialize_size(void) { return 8 + sizeof sms; }
bool retro_serialize(void *data, size_t size) {
  if (size < retro_serialize_size()) return false;
  uint32_t head[2] = { STATE_MAGIC, sizeof sms };
  memcpy(data, head, 8);
  memcpy((uint8_t *)data + 8, &sms, sizeof sms);
  return true;
}
bool retro_unserialize(const void *data, size_t size) {
  uint32_t head[2];
  if (size < retro_serialize_size()) return false;
  memcpy(head, data, 8);
  if (head[0] != STATE_MAGIC || head[1] != sizeof sms) return false;
  memcpy(&sms, (const uint8_t *)data + 8, sizeof sms);
  return true;
}

void *retro_get_memory_data(unsigned id) {
  return id == RETRO_MEMORY_SAVE_RAM ? sms.cart_ram : id == RETRO_MEMORY_SYSTEM_RAM ? sms.ram : NULL;
}
size_t retro_get_memory_size(unsigned id) {
  return id == RETRO_MEMORY_SAVE_RAM ? sizeof sms.cart_ram : id == RETRO_MEMORY_SYSTEM_RAM ? sizeof sms.ram : 0;
}

void retro_cheat_reset(void) {}
void retro_cheat_set(unsigned i, bool e, const char *c) { (void)i; (void)e; (void)c; }
