package ro.vatra.core

import org.junit.Assert.assertEquals
import org.junit.Test
import ro.vatra.core.net.HubError
import ro.vatra.core.net.hubError

class HubErrorTest {
    @Test fun notBoundIsTheUnboundMessage() = assertEquals(HubError.Unbound, hubError("not_bound"))

    @Test fun noRefusalIsOffline() = assertEquals(HubError.Offline, hubError(null))

    @Test fun otherRefusalsAreGeneric() {
        assertEquals(HubError.Refused, hubError("forbidden"))
        assertEquals(HubError.Refused, hubError("no_room_access"))
    }

    @Test fun caseAndWhitespaceDoNotFallThroughToOffline() {
        assertEquals(HubError.Unbound, hubError(" NOT_BOUND "))
        assertEquals(HubError.Unbound, hubError("Not_Bound"))
    }

    @Test fun aBlankOrUnknownRefusalStaysARefusal() {
        assertEquals(HubError.Refused, hubError(""))
        assertEquals(HubError.Refused, hubError("   "))
    }
}
