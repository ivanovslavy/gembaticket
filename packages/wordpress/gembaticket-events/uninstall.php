<?php
// Removes the plugin's settings and every cached API answer — on every site of a multisite network.
defined('WP_UNINSTALL_PLUGIN') || exit;

function gembaticket_events_uninstall_site(): void
{
    global $wpdb;
    delete_option('gembaticket_events');
    delete_option('gembaticket_events_cache_gen');
    delete_option('gembaticket_events_cache_keys'); // 1.0.x
    // the cached answers: gtev_ (fresh), gtevs_ (last good copy), gteve_ (a recent error), gtevl_ (refresh lock)
    foreach (['_transient_gtev', '_transient_timeout_gtev'] as $gembaticket_events_prefix) {
        // phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- one-off clean-up on uninstall
        $wpdb->query($wpdb->prepare("DELETE FROM {$wpdb->options} WHERE option_name LIKE %s", $wpdb->esc_like($gembaticket_events_prefix) . '%'));
    }
}

if (is_multisite()) {
    foreach (get_sites(['fields' => 'ids', 'number' => 0]) as $gembaticket_events_site) {
        switch_to_blog((int) $gembaticket_events_site);
        gembaticket_events_uninstall_site();
        restore_current_blog();
    }
} else {
    gembaticket_events_uninstall_site();
}
delete_site_transient('gembaticket_events_update');
