#pragma once
using gboolean = int;
using gpointer = void*;
struct GMainLoop;
#define TRUE 1
#define FALSE 0
GMainLoop* g_main_loop_new(void*, gboolean);
void g_main_loop_run(GMainLoop*);
void g_main_loop_quit(GMainLoop*);
void g_main_loop_unref(GMainLoop*);
unsigned int g_timeout_add_seconds(unsigned int, gboolean (*)(gpointer), gpointer);
unsigned int g_timeout_add(unsigned int, gboolean (*)(gpointer), gpointer);
unsigned int g_idle_add(gboolean (*)(gpointer), gpointer);
