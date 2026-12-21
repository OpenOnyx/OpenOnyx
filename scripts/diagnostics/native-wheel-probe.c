/* Opt-in input injector for the isolated profiling build only.
 * cc -shared -fPIC scripts/diagnostics/native-wheel-probe.c -o /tmp/native-wheel-probe.so \
 *   $(pkg-config --cflags --libs webkit2gtk-4.1)
 * Sends GDK events to its OWN webview, never to the OS input device or another app.
 */
#include <gtk/gtk.h>
#include <webkit2/webkit2.h>
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>
#include <string.h>
static GtkWidget *view;
static guint input_timer;
static unsigned sequence, remaining, mode;
static double input_x, input_y, delta_y;
static const char *control_file;
static GtkWidget *find_view(GtkWidget *widget) {
    if (WEBKIT_IS_WEB_VIEW(widget)) return widget;
    if (!GTK_IS_CONTAINER(widget)) return NULL;
    GList *children = gtk_container_get_children(GTK_CONTAINER(widget));
    GtkWidget *found = NULL;
    for (GList *child = children; child && !found; child = child->next)
        found = find_view(child->data);
    g_list_free(children);
    return found;
}
static void discover_view(void) {
    if (view || !gdk_display_get_default()) return;
    GList *windows = gtk_window_list_toplevels();
    for (GList *window = windows; window && !view; window = window->next) view = find_view(window->data);
    g_list_free(windows);
    if (view) {
        g_object_add_weak_pointer(G_OBJECT(view), (gpointer *)&view);
        GtkWidget *window = gtk_widget_get_toplevel(view);
        if (GTK_IS_WINDOW(window)) gtk_window_set_title(GTK_WINDOW(window), "OpenOnyx performance test — disposable vault");
    }
}
static gboolean send_wheel(gpointer unused) {
    if (!view || !gtk_widget_get_realized(view) || !remaining) { input_timer = 0; return G_SOURCE_REMOVE; }
    GdkDevice *pointer = gdk_seat_get_pointer(gdk_display_get_default_seat(gtk_widget_get_display(view)));
    GdkDevice *source = pointer;
    if (mode == 2) {
        GList *devices = gdk_device_manager_list_devices(gdk_display_get_device_manager(gtk_widget_get_display(view)), GDK_DEVICE_TYPE_SLAVE);
        for (GList *device = devices; device; device = device->next)
            if (gdk_device_get_source(device->data) == GDK_SOURCE_TOUCHPAD) { source = device->data; break; }
        g_list_free(devices);
    }
    GdkEvent *event = gdk_event_new(GDK_SCROLL);
    event->scroll.window = g_object_ref(gtk_widget_get_window(view));
    event->scroll.send_event = TRUE;
    event->scroll.time = (guint32)(g_get_monotonic_time() / 1000);
    event->scroll.x = input_x; event->scroll.y = input_y;
    event->scroll.x_root = input_x; event->scroll.y_root = input_y;
    event->scroll.direction = mode == 2 ? GDK_SCROLL_SMOOTH : GDK_SCROLL_DOWN;
    event->scroll.delta_y = mode == 2 ? delta_y : 0;
    gdk_event_set_device(event, pointer); gdk_event_set_source_device(event, source);
    gtk_widget_event(view, event); gdk_event_free(event);
    if (--remaining) return G_SOURCE_CONTINUE;
    input_timer = 0;
    return G_SOURCE_REMOVE;
}
static gboolean poll_control(gpointer unused) {
    discover_view();
    FILE *file = fopen(control_file, "r");
    if (!file) return G_SOURCE_CONTINUE;
    unsigned next, next_mode, count, period; double x, y, delta;
    int fields = fscanf(file, "%u %u %lf %lf %u %u %lf", &next, &next_mode, &x, &y, &count, &period, &delta);
    fclose(file);
    if (fields != 7 || next == sequence) return G_SOURCE_CONTINUE;
    if (next_mode > 2 || count > 1000 || period < 1 || period > 500 || x < 0 || x > 10000 || y < 0 || y > 10000 || delta < -5 || delta > 5) return G_SOURCE_CONTINUE;
    sequence = next;
    if (input_timer) { g_source_remove(input_timer); input_timer = 0; }
    if (!next_mode) return G_SOURCE_CONTINUE;
    if (!view) return G_SOURCE_CONTINUE;
    mode = next_mode; remaining = count; input_x = x; input_y = y; delta_y = delta;
    input_timer = g_timeout_add(period, send_wheel, NULL);
    return G_SOURCE_CONTINUE;
}
__attribute__((constructor)) static void install_probe(void) {
    const char *target = getenv("OPENONYX_SCROLL_PROBE_TARGET");
    control_file = getenv("OPENONYX_SCROLL_CONTROL_FILE");
    if (!target || !control_file) return;
    char executable[4096]; ssize_t length = readlink("/proc/self/exe", executable, sizeof(executable)-1);
    if (length < 0) return;
    executable[length] = 0;
    if (strcmp(executable, target)) return;
    g_timeout_add(10, poll_control, NULL);
}
