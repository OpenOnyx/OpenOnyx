/* Isolated WebKitGTK animation reproducer, requiring WebKitGTK >= 2.42.
 * Build:
 * cc scripts/diagnostics/webkit-frame-probe.c -o /tmp/webkit-frame-probe \
 *   $(pkg-config --cflags --libs webkit2gtk-4.1) -lm
 * Run /tmp/webkit-frame-probe on the target monitor.
 * The data manager is ephemeral; no OpenOnyx vault or profile is opened.
 */
#include <gtk/gtk.h>
#include <webkit2/webkit2.h>
#include <stdio.h>
#include <math.h>

static GtkWidget *probe_view;
static gboolean assert_display_rate;
static int exit_status = 1;

static void measured(WebKitUserContentManager *manager,
                     WebKitJavascriptResult *result, gpointer unused)
{
    gchar *summary = jsc_value_to_string(webkit_javascript_result_get_js_value(result));
    puts(summary);
    GdkWindow *window = gtk_widget_get_window(probe_view);
    GdkMonitor *monitor = gdk_display_get_monitor_at_window(gdk_window_get_display(window), window);
    double display_hz = gdk_monitor_get_refresh_rate(monitor) / 1000.0;
    GdkFrameClock *clock = gtk_widget_get_frame_clock(probe_view);
    gint64 interval = 0;
    gdk_frame_clock_get_refresh_info(clock, gdk_frame_clock_get_frame_time(clock), &interval, NULL);
    printf("Display: %.3f Hz; GTK refresh interval: %ld us\n", display_hz, interval);
    JSCValue *value = webkit_javascript_result_get_js_value(result);
    JSCValue *measurement = jsc_value_new_from_json(jsc_value_get_context(value), summary);
    JSCValue *rate = jsc_value_object_get_property(measurement, "animationCallbackHz");
    double measured_hz = jsc_value_to_double(rate);
    // Optional regression gate derives its target from this display. It is not
    // an application FPS setting. Allow missed frames under desktop load.
    exit_status = !assert_display_rate || (display_hz > 0 && interval > 0
        && fabs(1000000.0 / interval - display_hz) < display_hz * .05
        && measured_hz >= display_hz * .75) ? 0 : 1;
    g_object_unref(rate);
    g_object_unref(measurement);
    g_free(summary);
    WebKitFeatureList *features = webkit_settings_get_all_features();
    WebKitFeature *feature = webkit_feature_list_find(features, "PreferPageRenderingUpdatesNear60FPS");
    if (feature)
        printf("Near-60 preference after load: %d\n",
            webkit_settings_get_feature_enabled(
                webkit_web_view_get_settings(WEBKIT_WEB_VIEW(probe_view)), feature));
    webkit_feature_list_unref(features);
    gtk_main_quit();
}

static gboolean timeout(gpointer unused)
{
    fputs("No animation result within 15 seconds\n", stderr);
    gtk_main_quit();
    return G_SOURCE_REMOVE;
}

int main(int argc, char **argv)
{
    gtk_init(&argc, &argv);
    assert_display_rate = g_strv_contains((const gchar *const *)argv, "--assert-display-rate");
    WebKitWebsiteDataManager *data = webkit_website_data_manager_new_ephemeral();
    WebKitWebContext *context = webkit_web_context_new_with_website_data_manager(data);
    WebKitUserContentManager *manager = webkit_user_content_manager_new();
    webkit_user_content_manager_register_script_message_handler(manager, "measure");
    g_signal_connect(manager, "script-message-received::measure", G_CALLBACK(measured), NULL);
    GtkWidget *window = gtk_window_new(GTK_WINDOW_TOPLEVEL);
    gtk_window_set_default_size(GTK_WINDOW(window), 950, 700);
    probe_view = g_object_new(WEBKIT_TYPE_WEB_VIEW,
        "web-context", context, "user-content-manager", manager, NULL);
    WebKitFeatureList *features = webkit_settings_get_all_features();
    WebKitFeature *feature = webkit_feature_list_find(features, "PreferPageRenderingUpdatesNear60FPS");
    if (feature)
        webkit_settings_set_feature_enabled(
            webkit_web_view_get_settings(WEBKIT_WEB_VIEW(probe_view)), feature, FALSE);
    webkit_feature_list_unref(features);
    gtk_container_add(GTK_CONTAINER(window), probe_view);
    gtk_widget_show_all(window);
    gtk_widget_grab_focus(probe_view);
    webkit_web_view_load_html(WEBKIT_WEB_VIEW(probe_view),
        "<html><body style='background:#101010'>"
        "<div id='dot' style='width:12px;height:12px;background:cyan;will-change:transform'></div>"
        "<script>setTimeout(()=>{let intervals=[],last,n=0;function step(t){"
        "if(last)intervals.push(t-last);last=t;"
        "dot.style.transform='translateX('+(n%100)+'px)';"
        "if(++n<241)requestAnimationFrame(step);else "
        "{let sorted=[...intervals].sort((a,b)=>a-b);"
        "window.webkit.messageHandlers.measure.postMessage(JSON.stringify({"
        "animationCallbackHz:1000*intervals.length/intervals.reduce((a,b)=>a+b,0),"
        "medianMs:sorted[120],p95Ms:sorted[Math.ceil(sorted.length*.95)-1]}));}"
        "}requestAnimationFrame(step)},2000)</script></body></html>", "http://localhost/");
    g_timeout_add_seconds(15, timeout, NULL);
    gtk_main();
    return exit_status;
}
