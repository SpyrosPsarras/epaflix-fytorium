package com.epaflix.fytorium.platform

import android.net.NetworkCapabilities.TRANSPORT_CELLULAR
import android.net.NetworkCapabilities.TRANSPORT_VPN
import android.net.NetworkCapabilities.TRANSPORT_WIFI
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test

class NetworkKeyTest {
    private fun key(network: String, vararg transports: Int) = networkKey(network) { it in transports }

    @Test
    fun theSameNetworkOnAnotherTransportIsAnotherKey() {
        assertEquals("100:1", key("100", TRANSPORT_WIFI))
        assertEquals("100:0,4", key("100", TRANSPORT_CELLULAR, TRANSPORT_VPN))
        assertNotEquals(key("100", TRANSPORT_WIFI, TRANSPORT_VPN), key("100", TRANSPORT_CELLULAR, TRANSPORT_VPN))
        assertEquals(key("100", TRANSPORT_WIFI), key("100", TRANSPORT_WIFI))
    }
}
