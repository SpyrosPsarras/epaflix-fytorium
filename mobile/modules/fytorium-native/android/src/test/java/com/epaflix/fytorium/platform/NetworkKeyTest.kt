package com.epaflix.fytorium.platform

import android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET
import android.net.NetworkCapabilities.NET_CAPABILITY_NOT_SUSPENDED
import android.net.NetworkCapabilities.NET_CAPABILITY_VALIDATED
import android.net.NetworkCapabilities.TRANSPORT_CELLULAR
import android.net.NetworkCapabilities.TRANSPORT_USB
import android.net.NetworkCapabilities.TRANSPORT_VPN
import android.net.NetworkCapabilities.TRANSPORT_WIFI
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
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

    private fun online(capabilities: Set<Int>, transports: Set<Int>, kbps: Int = 1000) =
        onlineKey("100", { it in capabilities }, { it in transports }, kbps)

    @Test
    fun onlyAReachableNetworkHasAKey() {
        val reachable = setOf(NET_CAPABILITY_INTERNET, NET_CAPABILITY_VALIDATED, NET_CAPABILITY_NOT_SUSPENDED)
        assertNull(online(reachable - NET_CAPABILITY_VALIDATED, setOf(TRANSPORT_WIFI)))
        assertNull(online(reachable - NET_CAPABILITY_INTERNET, setOf(TRANSPORT_WIFI)))
        assertNull(online(reachable, setOf(TRANSPORT_USB)))
        assertEquals("100:1", online(reachable, setOf(TRANSPORT_WIFI)))
        assertNull(online(reachable - NET_CAPABILITY_NOT_SUSPENDED, setOf(TRANSPORT_CELLULAR)))
        assertNull(online(reachable, setOf(TRANSPORT_WIFI, TRANSPORT_VPN), kbps = 0))
        assertEquals("100:1,4", online(reachable, setOf(TRANSPORT_WIFI, TRANSPORT_VPN)))
    }
}
