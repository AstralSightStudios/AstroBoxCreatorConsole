package moe.astralsight.astroboxcc

import android.content.ComponentName
import android.content.pm.PackageManager
import android.app.Activity
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin

@TauriPlugin(name = "launcher_icon")
class LauncherIconPlugin(private val activity: Activity) : Plugin(activity) {
  @Command
  fun setMerchantLauncher(invoke: Invoke) {
    val enabled = invoke.getBoolean("enabled") ?: false
    val manager = activity.packageManager
    val original = ComponentName(activity, MainActivity::class.java)
    val merchant = ComponentName(activity, "moe.astralsight.astroboxcc.MerchantLauncher")
    val selected = if (enabled) merchant else original
    val disabled = if (enabled) original else merchant
    manager.setComponentEnabledSetting(selected, PackageManager.COMPONENT_ENABLED_STATE_ENABLED, PackageManager.DONT_KILL_APP)
    manager.setComponentEnabledSetting(disabled, PackageManager.COMPONENT_ENABLED_STATE_DISABLED, PackageManager.DONT_KILL_APP)
    invoke.resolve()
  }
}
