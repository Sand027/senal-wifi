# Escaneo WiFi usando la API nativa de Windows (wlanapi.dll).
# No depende del idioma del sistema (a diferencia de "netsh wlan").
# Uso: powershell -NoProfile -ExecutionPolicy Bypass -File wlan.ps1 [-NoScan] [-WaitMs 3500]
param([switch]$NoScan, [int]$WaitMs = 3500, [string]$CacheDir = '')
$ErrorActionPreference = 'Stop'

$src = @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class SenalWlan {
  [DllImport("wlanapi.dll")] static extern int WlanOpenHandle(uint v, IntPtr r, out uint nv, out IntPtr h);
  [DllImport("wlanapi.dll")] static extern int WlanCloseHandle(IntPtr h, IntPtr r);
  [DllImport("wlanapi.dll")] static extern int WlanEnumInterfaces(IntPtr h, IntPtr r, out IntPtr list);
  [DllImport("wlanapi.dll")] static extern int WlanScan(IntPtr h, ref Guid g, IntPtr ssid, IntPtr ie, IntPtr r);
  [DllImport("wlanapi.dll")] static extern int WlanGetNetworkBssList(IntPtr h, ref Guid g, IntPtr ssid, int bssType, bool sec, IntPtr r, out IntPtr list);
  [DllImport("wlanapi.dll")] static extern int WlanQueryInterface(IntPtr h, ref Guid g, int op, IntPtr r, out int size, out IntPtr data, IntPtr opType);
  [DllImport("wlanapi.dll")] static extern void WlanFreeMemory(IntPtr p);

  static string Mac(IntPtr p, int off) {
    byte[] b = new byte[6]; Marshal.Copy(IntPtr.Add(p, off), b, 0, 6);
    return BitConverter.ToString(b).Replace("-", ":").ToLower();
  }
  static string Ssid(IntPtr p, int off) {
    int len = Marshal.ReadInt32(p, off); if (len < 0 || len > 32) len = 0;
    byte[] b = new byte[len]; Marshal.Copy(IntPtr.Add(p, off + 4), b, 0, len);
    bool allZero = true; foreach (byte x in b) if (x != 0) { allZero = false; break; }
    if (len == 0 || allZero) return "";
    return Encoding.UTF8.GetString(b);
  }
  public static int FreqToChannel(int mhz) {
    if (mhz == 2484) return 14;
    if (mhz >= 2412 && mhz <= 2472) return (mhz - 2407) / 5;
    if (mhz >= 5955 && mhz <= 7115) return (mhz - 5950) / 5;
    if (mhz >= 5000 && mhz <= 5900) return (mhz - 5000) / 5;
    return 0;
  }
  static string Band(int mhz) { return mhz < 3000 ? "2.4" : (mhz >= 5925 ? "6" : "5"); }
  static string Phy(int t) {
    switch (t) { case 4: return "802.11a"; case 5: return "802.11b"; case 6: return "802.11g"; case 7: return "802.11n";
      case 8: return "802.11ac"; case 10: return "802.11ax"; case 11: return "802.11be"; default: return "otro"; }
  }

  static void ParseIes(byte[] ie, Dictionary<string, object> d, int band) {
    int width = 20; string sec = "Abierta"; bool he = false, eht = false; int i = 0;
    while (i + 2 <= ie.Length) {
      int id = ie[i], len = ie[i + 1]; if (i + 2 + len > ie.Length) break;
      int o = i + 2;
      if (id == 61 && len >= 2) { // HT Operation
        int off = ie[o + 1] & 0x03; bool any = (ie[o + 1] & 0x04) != 0;
        if (off == 1 || off == 3) { if (any && width < 40) width = 40; d["htSecondary"] = off == 1 ? "arriba" : "abajo"; }
      } else if (id == 192 && len >= 3) { // VHT Operation
        int w = ie[o], s0 = ie[o + 1], s1 = ie[o + 2];
        if (w == 1) { width = Math.Max(width, 80); if (s1 != 0 && Math.Abs(s1 - s0) == 8) width = 160; if (s1 != 0 && Math.Abs(s1 - s0) > 16) width = 160; d["centerSeg"] = s1 != 0 && Math.Abs(s1 - s0) == 8 ? s1 : s0; }
        else if (w == 2) { width = 160; d["centerSeg"] = s0; }
        else if (w == 3) { width = 160; d["centerSeg"] = s0; }
      } else if (id == 11 && len >= 5) { // BSS Load
        d["stations"] = ie[o] | (ie[o + 1] << 8);
        d["utilization"] = Math.Round(ie[o + 2] / 255.0 * 100.0);
      } else if (id == 48 && len >= 2) { // RSN
        sec = "WPA2";
        int p = o + 2 + 4; // version + group cipher
        if (p + 2 <= o + len) { int pc = ie[p] | (ie[p + 1] << 8); p += 2 + pc * 4;
          if (p + 2 <= o + len) { int ac = ie[p] | (ie[p + 1] << 8); p += 2; bool psk = false, sae = false;
            for (int k = 0; k < ac && p + 4 <= o + len; k++, p += 4) { int t = ie[p + 3]; if (t == 2 || t == 6) psk = true; if (t == 8 || t == 24) sae = true; if (t == 1 || t == 5) sec = "WPA2-Enterprise"; }
            if (sae && psk) sec = "WPA2/WPA3"; else if (sae) sec = "WPA3"; } }
      } else if (id == 221 && len >= 4 && ie[o] == 0x00 && ie[o + 1] == 0x50 && ie[o + 2] == 0xF2 && ie[o + 3] == 1) {
        if (sec == "Abierta") sec = "WPA";
      } else if (id == 255 && len >= 1) {
        if (ie[o] == 35) he = true; if (ie[o] == 108) eht = true;
      }
      i += 2 + len;
    }
    if (band == 24 && width > 40) width = 40;
    d["width"] = width; d["security"] = sec; d["wifi6"] = he; d["wifi7"] = eht;
  }

  public static List<Dictionary<string, object>> Run(bool scan, int waitMs, out string error, out List<Dictionary<string, object>> ifaces) {
    error = null; ifaces = new List<Dictionary<string, object>>();
    var result = new List<Dictionary<string, object>>();
    uint nv; IntPtr h; int rc = WlanOpenHandle(2, IntPtr.Zero, out nv, out h);
    if (rc != 0) { error = "WlanOpenHandle:" + rc; return result; }
    try {
      IntPtr list; rc = WlanEnumInterfaces(h, IntPtr.Zero, out list);
      if (rc != 0) { error = "WlanEnumInterfaces:" + rc; return result; }
      int n = Marshal.ReadInt32(list, 0); var guids = new List<Guid>();
      for (int k = 0; k < n; k++) {
        IntPtr e = IntPtr.Add(list, 8 + k * 532);
        byte[] gb = new byte[16]; Marshal.Copy(e, gb, 0, 16); Guid g = new Guid(gb);
        string desc = Marshal.PtrToStringUni(IntPtr.Add(e, 16));
        int state = Marshal.ReadInt32(e, 528);
        var info = new Dictionary<string, object>();
        info["guid"] = g.ToString(); info["description"] = desc; info["connected"] = state == 1;
        if (state == 1) {
          int sz; IntPtr data;
          if (WlanQueryInterface(h, ref g, 7, IntPtr.Zero, out sz, out data, IntPtr.Zero) == 0) {
            info["profile"] = Marshal.PtrToStringUni(IntPtr.Add(data, 8));
            info["ssid"] = Ssid(data, 520);
            info["bssid"] = Mac(data, 560);
            info["phy"] = Phy(Marshal.ReadInt32(data, 568));
            info["quality"] = Marshal.ReadInt32(data, 576);
            info["rxRate"] = Marshal.ReadInt32(data, 580) / 1000;
            info["txRate"] = Marshal.ReadInt32(data, 584) / 1000;
            WlanFreeMemory(data);
          }
          if (WlanQueryInterface(h, ref g, 8, IntPtr.Zero, out sz, out data, IntPtr.Zero) == 0) { info["channel"] = Marshal.ReadInt32(data, 0); WlanFreeMemory(data); }
          if (WlanQueryInterface(h, ref g, 0x10000102, IntPtr.Zero, out sz, out data, IntPtr.Zero) == 0) { info["rssi"] = Marshal.ReadInt32(data, 0); WlanFreeMemory(data); }
        }
        ifaces.Add(info); guids.Add(g);
      }
      WlanFreeMemory(list);
      if (scan) { for (int k = 0; k < guids.Count; k++) { Guid g = guids[k]; WlanScan(h, ref g, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero); } System.Threading.Thread.Sleep(waitMs); }
      for (int k = 0; k < guids.Count; k++) {
        Guid g = guids[k]; IntPtr bl;
        rc = WlanGetNetworkBssList(h, ref g, IntPtr.Zero, 3, false, IntPtr.Zero, out bl);
        if (rc != 0) { error = (rc == 5 ? "ACCESS_DENIED" : "WlanGetNetworkBssList:" + rc); continue; }
        int cnt = Marshal.ReadInt32(bl, 4);
        for (int j = 0; j < cnt; j++) {
          IntPtr e = IntPtr.Add(bl, 8 + j * 360);
          var d = new Dictionary<string, object>();
          d["ssid"] = Ssid(e, 0);
          d["bssid"] = Mac(e, 40);
          d["phy"] = Phy(Marshal.ReadInt32(e, 52));
          d["rssi"] = Marshal.ReadInt32(e, 56);
          d["quality"] = Marshal.ReadInt32(e, 60);
          int mhz = Marshal.ReadInt32(e, 92) / 1000;
          d["frequency"] = mhz; d["channel"] = FreqToChannel(mhz); d["band"] = Band(mhz);
          int ieOff = Marshal.ReadInt32(e, 352), ieSize = Marshal.ReadInt32(e, 356);
          byte[] ie = new byte[Math.Max(0, ieSize)];
          if (ieSize > 0) Marshal.Copy(IntPtr.Add(e, ieOff), ie, 0, ieSize);
          ParseIes(ie, d, mhz < 3000 ? 24 : 5);
          d["iface"] = g.ToString();
          result.Add(d);
        }
        WlanFreeMemory(bl);
      }
    } finally { WlanCloseHandle(h, IntPtr.Zero); }
    return result;
  }
}
'@

try {
  # El código C# se compila una sola vez y se guarda como DLL: las siguientes lecturas no recompilan (~3 s menos)
  $dll = $null
  if ($CacheDir) { $dll = Join-Path $CacheDir ("senal-wlan-{0}.dll" -f $src.Length) }
  if ($dll -and (Test-Path -LiteralPath $dll)) { Add-Type -LiteralPath $dll }
  elseif ($dll) {
    try { Add-Type -TypeDefinition $src -Language CSharp -OutputAssembly $dll; Add-Type -LiteralPath $dll }
    catch { if (-not ('SenalWlan' -as [type])) { Add-Type -TypeDefinition $src -Language CSharp } }
  }
  else { Add-Type -TypeDefinition $src -Language CSharp }
  $err = $null; $ifs = $null
  $nets = [SenalWlan]::Run(-not $NoScan, $WaitMs, [ref]$err, [ref]$ifs)
  $out = [ordered]@{ ok = $true; error = $err; interfaces = @($ifs); networks = @($nets); at = (Get-Date).ToString('o') }
  $out | ConvertTo-Json -Depth 6 -Compress
} catch {
  @{ ok = $false; error = $_.Exception.Message; interfaces = @(); networks = @() } | ConvertTo-Json -Compress
}
