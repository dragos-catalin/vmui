package ro.vatra.core.net

/** Which localised hub message a screen shows when it has no data: the refusal kind, or plain offline. */
enum class HubError { Unbound, Refused, Offline }

/**
 * Maps a hub refusal code to the message a screen shows, so TV, Wear and any future surface decide
 * identically. Platform-free: the caller turns [HubError] into a string resource at the UI edge.
 *
 * - `null` (the hub never answered a refusal) → [HubError.Offline].
 * - `not_bound`, ignoring case and surrounding whitespace → [HubError.Unbound].
 * - any other refusal (an empty or unknown code included) → [HubError.Refused]; it never falls
 *   through to offline, so a refusal is never hidden as a network problem.
 */
fun hubError(code: String?): HubError {
    val normalised = code?.trim()?.lowercase()
    return when {
        normalised == null -> HubError.Offline
        normalised == "not_bound" -> HubError.Unbound
        else -> HubError.Refused
    }
}
