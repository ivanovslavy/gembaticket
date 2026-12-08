<?php
defined('ABSPATH') || exit;

/**
 * The few GembaTicket Catalog API calls the plugin needs, through the WordPress HTTP API (wp_remote_get), so the
 * site's proxy and SSL settings apply. Returns the decoded page, or a WP_Error whose code is the API's error code
 * (data: retry_after in seconds when the API sent Retry-After).
 */
final class GembaTicket_Events_Api
{
    private const BASE = 'https://api.gembaticket.com/v1';

    /** @return array|\WP_Error */
    public static function events(string $key, array $params)
    {
        $url = add_query_arg(array_map('rawurlencode', $params), self::BASE . '/events');
        $res = wp_remote_get($url, [
            'timeout' => 5,
            'headers' => ['Authorization' => 'Bearer ' . $key, 'Accept' => 'application/json'],
            'user-agent' => 'gembaticket-events-wordpress/' . GEMBATICKET_EVENTS_VERSION . '; ' . home_url('/'),
        ]);
        if (is_wp_error($res)) {
            return new \WP_Error('network_error', $res->get_error_message());
        }
        $status = (int) wp_remote_retrieve_response_code($res);
        $body = json_decode((string) wp_remote_retrieve_body($res), true);
        if ($status < 200 || $status >= 300 || !is_array($body) || !isset($body['data']) || !is_array($body['data'])) {
            $code = is_array($body) && isset($body['error']['code']) && is_string($body['error']['code']) ? $body['error']['code'] : ($status >= 200 && $status < 300 ? 'invalid_response' : 'http_' . $status);
            $retry = trim((string) wp_remote_retrieve_header($res, 'retry-after'));
            return new \WP_Error(sanitize_key($code), is_array($body) && isset($body['error']['message']) ? (string) $body['error']['message'] : '', ['retry_after' => ctype_digit($retry) ? (int) $retry : 0]);
        }
        return $body;
    }
}
