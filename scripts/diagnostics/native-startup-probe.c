/* Opt-in document-start instrumentation, only in the explicitly named test
 * executable. No system injection or changes to a normal application build.
 * cc -shared -fPIC scripts/diagnostics/native-startup-probe.c -o /tmp/startup-probe.so \
 *   $(pkg-config --cflags --libs webkit2gtk-4.1) -ldl
 */
#define _GNU_SOURCE
#include <webkit2/webkit2.h>
#include <dlfcn.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

static void instrument(WebKitWebView *view) {
    const char *target = getenv("OPENONYX_STARTUP_PROBE_TARGET");
    const char *script_path = getenv("OPENONYX_STARTUP_PROBE_SCRIPT");
    if (!target || !script_path || g_object_get_data(G_OBJECT(view), "oo-startup-probe")) return;
    char executable[4096];
    ssize_t length = readlink("/proc/self/exe", executable, sizeof(executable) - 1);
    if (length < 0) return;
    executable[length] = 0;
    if (strcmp(executable, target)) return;
    gchar *source = NULL;
    gsize size = 0;
    if (!g_file_get_contents(script_path, &source, &size, NULL)) return;
    if (size < 250000) {
        WebKitUserScript *script = webkit_user_script_new(source,
            WEBKIT_USER_CONTENT_INJECT_TOP_FRAME, WEBKIT_USER_SCRIPT_INJECT_AT_DOCUMENT_START,
            NULL, NULL);
        webkit_user_content_manager_add_script(webkit_web_view_get_user_content_manager(view), script);
        webkit_user_script_unref(script);
        g_object_set_data(G_OBJECT(view), "oo-startup-probe", GINT_TO_POINTER(1));
    }
    g_free(source);
}

void webkit_web_view_load_uri(WebKitWebView *view, const gchar *uri) {
    void (*original)(WebKitWebView *, const gchar *) = dlsym(RTLD_NEXT, "webkit_web_view_load_uri");
    instrument(view);
    original(view, uri);
}

void webkit_web_view_load_html(WebKitWebView *view, const gchar *html, const gchar *base_uri) {
    void (*original)(WebKitWebView *, const gchar *, const gchar *) = dlsym(RTLD_NEXT, "webkit_web_view_load_html");
    instrument(view);
    original(view, html, base_uri);
}
