import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const MANIFEST_PERMISSIONS = [
  [
    "android.permission.RECORD_AUDIO",
    '<uses-permission android:name="android.permission.RECORD_AUDIO" />',
  ],
  [
    "android.permission.MODIFY_AUDIO_SETTINGS",
    '<uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />',
  ],
  [
    "android.permission.POST_NOTIFICATIONS",
    '<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />',
  ],
  [
    "android.permission.FOREGROUND_SERVICE",
    '<uses-permission android:name="android.permission.FOREGROUND_SERVICE" />',
  ],
  [
    "android.permission.FOREGROUND_SERVICE_SPECIAL_USE",
    '<uses-permission android:name="android.permission.FOREGROUND_SERVICE_SPECIAL_USE" />',
  ],
  [
    "android.permission.SCHEDULE_EXACT_ALARM",
    '<uses-permission android:name="android.permission.SCHEDULE_EXACT_ALARM" />',
  ],
  [
    "android.permission.VIBRATE",
    '<uses-permission android:name="android.permission.VIBRATE" />',
  ],
  [
    "android.permission.WAKE_LOCK",
    '<uses-permission android:name="android.permission.WAKE_LOCK" />',
  ],
  [
    "android.hardware.microphone",
    '<uses-feature android:name="android.hardware.microphone" android:required="false" />',
  ],
];

const TIMER_COMPONENTS_XML = `        <service
            android:name=".TimerService"
            android:exported="false"
            android:foregroundServiceType="specialUse">
            <property
                android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE"
                android:value="Cooking and task countdown timer" />
        </service>
        <receiver
            android:name=".TimerAlarmReceiver"
            android:exported="false" />`;

export function patchManifest(xml) {
  let out = xml;
  const additions = [];
  for (const [needle, entry] of MANIFEST_PERMISSIONS) {
    if (!out.includes(needle)) {
      additions.push(`    ${entry}`);
    }
  }
  if (additions.length) {
    const marker = out.indexOf("<application");
    if (marker === -1) {
      throw new Error("Could not find <application in AndroidManifest.xml");
    }
    out =
      out.slice(0, marker) + additions.join("\n") + "\n\n" + out.slice(marker);
  }
  if (!out.includes('android:name=".TimerService"')) {
    const closeIdx = out.lastIndexOf("</application>");
    if (closeIdx === -1) {
      throw new Error("Could not find </application> in AndroidManifest.xml");
    }
    out =
      out.slice(0, closeIdx) +
      TIMER_COMPONENTS_XML +
      "\n    " +
      out.slice(closeIdx);
  }
  return out;
}

export function generateTimerService(pkg) {
  return `package ${pkg}

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.core.app.NotificationCompat
import org.json.JSONArray
import org.json.JSONObject

class TimerService : Service() {
  private var alarmPlayer: MediaPlayer? = null
  private var ringingId: String? = null
  private var ringingLabel: String = "timer"
  private val handler = Handler(Looper.getMainLooper())
  private val autoStopAlarm = Runnable {
    stopAlarmRinging()
    updateForegroundState()
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    createChannels(this)
  }

  override fun onDestroy() {
    stopAlarmRinging()
    super.onDestroy()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val action = intent?.action ?: ACTION_SCHEDULE
    val id = intent?.getStringExtra(EXTRA_ID).orEmpty()
    when (action) {
      ACTION_SCHEDULE -> {
        if (id.isNotBlank()) {
          val label = intent?.getStringExtra(EXTRA_LABEL)?.ifBlank { "timer" } ?: "timer"
          val endAtMs = intent?.getLongExtra(EXTRA_END_AT, 0L) ?: 0L
          if (endAtMs > System.currentTimeMillis()) {
            putActiveTimer(this, id, label, endAtMs)
            scheduleAlarm(this, id, label, endAtMs)
            if (ringingId == id) stopAlarmRinging()
            cancelAlertNotification(this, id)
          }
        }
      }
      ACTION_CANCEL -> {
        if (id.isNotBlank()) {
          removeActiveTimer(this, id)
          cancelAlarm(this, id)
          if (ringingId == id) stopAlarmRinging()
          cancelAlertNotification(this, id)
          if (intent?.getBooleanExtra(EXTRA_FROM_NOTIFICATION, false) == true) {
            enqueueEvent(this, "cancel", id, System.currentTimeMillis())
            onTimerEventsChanged?.invoke()
          }
        }
      }
      ACTION_PAUSE -> {
        if (id.isNotBlank()) {
          removeActiveTimer(this, id)
          cancelAlarm(this, id)
          enqueueEvent(this, "pause", id, System.currentTimeMillis())
          onTimerEventsChanged?.invoke()
        }
      }
      ACTION_DISMISS_ALERT -> {
        stopAlarmRinging()
        if (id.isNotBlank()) {
          cancelAlertNotification(this, id)
          if (intent?.getBooleanExtra(EXTRA_FROM_NOTIFICATION, false) == true) {
            enqueueEvent(this, "dismiss", id, System.currentTimeMillis())
            onTimerEventsChanged?.invoke()
          }
        }
      }
      ACTION_ALARM_FIRED -> {
        if (id.isNotBlank()) {
          val label = intent?.getStringExtra(EXTRA_LABEL)?.ifBlank { "timer" } ?: "timer"
          removeActiveTimer(this, id)
          ringingId = id
          ringingLabel = label
          startAlarmRinging()
        }
      }
      ACTION_TEST_SOUND -> {
        ringingId = "__test__"
        ringingLabel = "test alarm sound"
        startAlarmRinging(durationMs = 2600L)
      }
    }

    return updateForegroundState()
  }

  private fun updateForegroundState(): Int {
    val active = loadActiveTimers(this)
    val currentRingingId = ringingId
    if (currentRingingId != null && currentRingingId != "__test__") {
      val notification = buildRingingNotification(currentRingingId, ringingLabel)
      startAsForeground(notification)
      return START_STICKY
    }
    if (active.isEmpty()) {
      if (currentRingingId == "__test__") {
        return START_NOT_STICKY
      }
      stopForeground(STOP_FOREGROUND_REMOVE)
      stopSelf()
      return START_NOT_STICKY
    }
    val next = active.minByOrNull { it.endAtMs }!!
    val notification = buildOngoingNotification(next, active.size)
    startAsForeground(notification)
    return START_STICKY
  }

  private fun startAsForeground(notification: Notification) {
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        startForeground(ONGOING_NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
      } else {
        startForeground(ONGOING_NOTIFICATION_ID, notification)
      }
    } catch (_: RuntimeException) {
      val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
      nm?.notify(ONGOING_NOTIFICATION_ID, notification)
    }
  }

  private fun startAlarmRinging(durationMs: Long = 120_000L) {
    stopAlarmRinging(clearRinging = false)
    val uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
      ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
      ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
    if (uri != null) {
      try {
        val attrs = AudioAttributes.Builder()
          .setUsage(AudioAttributes.USAGE_ALARM)
          .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
          .build()
        val player = MediaPlayer().apply {
          setAudioAttributes(attrs)
          setDataSource(this@TimerService, uri)
          isLooping = true
          setVolume(1.0f, 1.0f)
          prepare()
          start()
        }
        alarmPlayer = player
      } catch (_: Exception) {
        alarmPlayer = null
      }
    }
    startVibration()
    handler.removeCallbacks(autoStopAlarm)
    handler.postDelayed(autoStopAlarm, durationMs)
  }

  private fun stopAlarmRinging(clearRinging: Boolean = true) {
    handler.removeCallbacks(autoStopAlarm)
    try {
      alarmPlayer?.let { p ->
        if (p.isPlaying) p.stop()
        p.release()
      }
    } catch (_: Exception) {
    } finally {
      alarmPlayer = null
    }
    stopVibration()
    if (clearRinging) {
      ringingId = null
    }
  }

  private fun getVibrator(): Vibrator? {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      val vm = getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
      vm?.defaultVibrator
    } else {
      @Suppress("DEPRECATION")
      getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
    }
  }

  private fun startVibration() {
    try {
      val v = getVibrator() ?: return
      val pattern = longArrayOf(0, 450, 200, 450, 200, 700, 450)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        v.vibrate(VibrationEffect.createWaveform(pattern, 0))
      } else {
        @Suppress("DEPRECATION")
        v.vibrate(pattern, 0)
      }
    } catch (_: Exception) {
    }
  }

  private fun stopVibration() {
    try {
      getVibrator()?.cancel()
    } catch (_: Exception) {
    }
  }

  private fun buildRingingNotification(id: String, label: String): Notification {
    val openIntent = Intent(this, MainActivity::class.java).apply {
      flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
    }
    val openPending = PendingIntent.getActivity(
      this,
      alertNotificationId(id),
      openIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
    val dismissIntent = Intent(this, TimerService::class.java).apply {
      action = ACTION_DISMISS_ALERT
      putExtra(EXTRA_ID, id)
      putExtra(EXTRA_FROM_NOTIFICATION, true)
    }
    val dismissPending = PendingIntent.getService(
      this,
      alertNotificationId(id) + 1,
      dismissIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
    val smallIcon = applicationInfo.icon.takeIf { it != 0 } ?: android.R.drawable.ic_lock_idle_alarm
    return NotificationCompat.Builder(this, CHANNEL_ALERT)
      .setSmallIcon(smallIcon)
      .setContentTitle("beaver · time's up!")
      .setContentText(label)
      .setContentIntent(openPending)
      .setOngoing(true)
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setCategory(NotificationCompat.CATEGORY_ALARM)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .addAction(0, "Stop alarm", dismissPending)
      .build()
  }

  private fun buildOngoingNotification(next: ActiveTimer, count: Int): Notification {
    val openIntent = Intent(this, MainActivity::class.java).apply {
      flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
    }
    val openPending = PendingIntent.getActivity(
      this,
      101,
      openIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
    val pauseIntent = Intent(this, TimerService::class.java).apply {
      action = ACTION_PAUSE
      putExtra(EXTRA_ID, next.id)
      putExtra(EXTRA_FROM_NOTIFICATION, true)
    }
    val pausePending = PendingIntent.getService(
      this,
      201,
      pauseIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
    val cancelIntent = Intent(this, TimerService::class.java).apply {
      action = ACTION_CANCEL
      putExtra(EXTRA_ID, next.id)
      putExtra(EXTRA_FROM_NOTIFICATION, true)
    }
    val cancelPending = PendingIntent.getService(
      this,
      202,
      cancelIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
    val smallIcon = applicationInfo.icon.takeIf { it != 0 } ?: android.R.drawable.ic_lock_idle_alarm
    val extraCount = if (count > 1) " (+\${count - 1} more)" else ""
    return NotificationCompat.Builder(this, CHANNEL_ONGOING)
      .setSmallIcon(smallIcon)
      .setContentTitle("beaver · \${next.label}\$extraCount")
      .setContentText("Timer running")
      .setContentIntent(openPending)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setCategory(NotificationCompat.CATEGORY_ALARM)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setWhen(next.endAtMs)
      .setShowWhen(true)
      .setUsesChronometer(true)
      .setChronometerCountDown(true)
      .addAction(0, "Pause", pausePending)
      .addAction(0, "Cancel", cancelPending)
      .build()
  }

  data class ActiveTimer(val id: String, val label: String, val endAtMs: Long)

  companion object {
    const val CHANNEL_ONGOING = "beaver_timer_running"
    const val CHANNEL_ALERT = "beaver_timer_alerts_v2"
    const val ONGOING_NOTIFICATION_ID = 5201
    const val PREFS_NAME = "beaver_timers_native"
    const val PREFS_ACTIVE = "active_timers"
    const val PREFS_EVENTS = "pending_events"

    const val ACTION_SCHEDULE = "${pkg}.action.TIMER_SCHEDULE"
    const val ACTION_CANCEL = "${pkg}.action.TIMER_CANCEL"
    const val ACTION_PAUSE = "${pkg}.action.TIMER_PAUSE"
    const val ACTION_DISMISS_ALERT = "${pkg}.action.TIMER_DISMISS"
    const val ACTION_ALARM_FIRED = "${pkg}.action.TIMER_FIRED"
    const val ACTION_TEST_SOUND = "${pkg}.action.TIMER_TEST"

    const val EXTRA_ID = "timer_id"
    const val EXTRA_LABEL = "timer_label"
    const val EXTRA_END_AT = "timer_end_at"
    const val EXTRA_FROM_NOTIFICATION = "from_notification"

    private val lock = Any()

    @Volatile
    var onTimerEventsChanged: (() -> Unit)? = null

    fun createChannels(context: Context) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
      val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
      val ongoing = NotificationChannel(
        CHANNEL_ONGOING,
        "Running timers",
        NotificationManager.IMPORTANCE_LOW
      ).apply {
        description = "Shows active recipe and task countdowns while Beaver is minimized"
        lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        setSound(null, null)
        enableVibration(false)
      }
      val alert = NotificationChannel(
        CHANNEL_ALERT,
        "Timer alarm",
        NotificationManager.IMPORTANCE_HIGH
      ).apply {
        description = "Loud alarm when a Beaver timer reaches zero"
        lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        setSound(null, null)
        enableVibration(false)
      }
      manager.createNotificationChannel(ongoing)
      manager.createNotificationChannel(alert)
    }

    fun alarmRequestCode(id: String): Int = (id.hashCode() and 0x0fffffff) + 6000
    fun alertNotificationId(id: String): Int = (id.hashCode() and 0x0fffffff) + 9000

    fun scheduleAlarm(context: Context, id: String, label: String, endAtMs: Long) {
      val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
      val intent = Intent(context, TimerAlarmReceiver::class.java).apply {
        action = ACTION_ALARM_FIRED
        putExtra(EXTRA_ID, id)
        putExtra(EXTRA_LABEL, label)
      }
      val pi = PendingIntent.getBroadcast(
        context,
        alarmRequestCode(id),
        intent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      )
      try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
          if (alarmManager.canScheduleExactAlarms()) {
            alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, endAtMs, pi)
          } else {
            alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, endAtMs, pi)
          }
        } else {
          alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, endAtMs, pi)
        }
      } catch (_: SecurityException) {
        alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, endAtMs, pi)
      }
    }

    fun cancelAlarm(context: Context, id: String) {
      val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
      val intent = Intent(context, TimerAlarmReceiver::class.java).apply {
        action = ACTION_ALARM_FIRED
        putExtra(EXTRA_ID, id)
      }
      val pi = PendingIntent.getBroadcast(
        context,
        alarmRequestCode(id),
        intent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      )
      alarmManager.cancel(pi)
    }

    fun cancelAlertNotification(context: Context, id: String) {
      val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
      manager.cancel(alertNotificationId(id))
    }

    fun loadActiveTimers(context: Context): List<ActiveTimer> {
      synchronized(lock) {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val raw = prefs.getString(PREFS_ACTIVE, "[]") ?: "[]"
        val arr = try { JSONArray(raw) } catch (_: Exception) { JSONArray() }
        val now = System.currentTimeMillis()
        val list = mutableListOf<ActiveTimer>()
        for (i in 0 until arr.length()) {
          val obj = arr.optJSONObject(i) ?: continue
          val id = obj.optString("id")
          val label = obj.optString("label", "timer")
          val endAt = obj.optLong("endAtMs", 0L)
          if (id.isNotBlank() && endAt > now) {
            list.add(ActiveTimer(id, label, endAt))
          }
        }
        return list
      }
    }

    fun putActiveTimer(context: Context, id: String, label: String, endAtMs: Long) {
      synchronized(lock) {
        val list = loadActiveTimers(context).filter { it.id != id }.toMutableList()
        list.add(ActiveTimer(id, label, endAtMs))
        saveActiveTimers(context, list)
      }
    }

    fun removeActiveTimer(context: Context, id: String) {
      synchronized(lock) {
        val list = loadActiveTimers(context).filter { it.id != id }
        saveActiveTimers(context, list)
      }
    }

    private fun saveActiveTimers(context: Context, list: List<ActiveTimer>) {
      val arr = JSONArray()
      for (t in list) {
        arr.put(JSONObject().apply {
          put("id", t.id)
          put("label", t.label)
          put("endAtMs", t.endAtMs)
        })
      }
      context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        .edit()
        .putString(PREFS_ACTIVE, arr.toString())
        .apply()
    }

    fun enqueueEvent(context: Context, action: String, id: String, atMs: Long) {
      synchronized(lock) {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val raw = prefs.getString(PREFS_EVENTS, "[]") ?: "[]"
        val arr = try { JSONArray(raw) } catch (_: Exception) { JSONArray() }
        arr.put(JSONObject().apply {
          put("action", action)
          put("id", id)
          put("atMs", atMs)
        })
        prefs.edit().putString(PREFS_EVENTS, arr.toString()).apply()
      }
    }

    fun drainEvents(context: Context): String {
      synchronized(lock) {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val raw = prefs.getString(PREFS_EVENTS, "[]") ?: "[]"
        if (raw != "[]") {
          prefs.edit().putString(PREFS_EVENTS, "[]").apply()
        }
        return raw
      }
    }
  }
}
`;
}

export function generateTimerAlarmReceiver(pkg) {
  return `package ${pkg}

import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

class TimerAlarmReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    val id = intent?.getStringExtra(TimerService.EXTRA_ID).orEmpty()
    val label = intent?.getStringExtra(TimerService.EXTRA_LABEL)?.ifBlank { "timer" } ?: "timer"
    if (id.isBlank()) return

    val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
    val lock = pm?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "\${context.packageName}:timer_alert")
    try {
      lock?.acquire(15_000L)
      TimerService.createChannels(context)
      TimerService.removeActiveTimer(context, id)
      TimerService.enqueueEvent(context, "done", id, System.currentTimeMillis())
      TimerService.onTimerEventsChanged?.invoke()

      val ringIntent = Intent(context, TimerService::class.java).apply {
        action = TimerService.ACTION_ALARM_FIRED
        putExtra(TimerService.EXTRA_ID, id)
        putExtra(TimerService.EXTRA_LABEL, label)
      }
      try {
        ContextCompat.startForegroundService(context, ringIntent)
      } catch (_: RuntimeException) {
        // Fallback high-priority notification if foreground start is blocked.
        val openIntent = Intent(context, MainActivity::class.java).apply {
          flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val openPending = PendingIntent.getActivity(
          context,
          TimerService.alertNotificationId(id),
          openIntent,
          PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val smallIcon = context.applicationInfo.icon.takeIf { it != 0 } ?: android.R.drawable.ic_lock_idle_alarm
        val notification = NotificationCompat.Builder(context, TimerService.CHANNEL_ALERT)
          .setSmallIcon(smallIcon)
          .setContentTitle("beaver · time's up!")
          .setContentText(label)
          .setContentIntent(openPending)
          .setAutoCancel(true)
          .setPriority(NotificationCompat.PRIORITY_MAX)
          .setCategory(NotificationCompat.CATEGORY_ALARM)
          .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
          .build()
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
        manager?.notify(TimerService.alertNotificationId(id), notification)
      }
    } finally {
      try {
        if (lock?.isHeld == true) lock.release()
      } catch (_: RuntimeException) {
      }
    }
  }
}
`;
}

export function patchMainActivity(kt) {
  const pkgMatch = kt.match(/^\s*package\s+([A-Za-z0-9_.]+)/m);
  if (!pkgMatch) {
    throw new Error("Could not find package declaration in MainActivity.kt");
  }
  const pkg = pkgMatch[1];
  return `package ${pkg}

import android.Manifest
import android.app.AlarmManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.MediaRecorder
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.core.app.ActivityCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.io.File

class BeaverAndroidBridge(private val activity: MainActivity) {
  private val recLock = Any()
  private var recorder: MediaRecorder? = null
  private var recordFile: File? = null

  @JavascriptInterface
  fun startVoiceRecording(): String {
    if (ContextCompat.checkSelfPermission(activity, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
      activity.runOnUiThread {
        ActivityCompat.requestPermissions(activity, arrayOf(Manifest.permission.RECORD_AUDIO), 1003)
      }
      return JSONObject().apply {
        put("ok", false)
        put("error", "Allow microphone access for Beaver, then tap Record again.")
      }.toString()
    }
    synchronized(recLock) {
      cleanupRecorderLocked()
      val outFile = File(activity.cacheDir, "beaver-voice-\${System.currentTimeMillis()}.m4a")
      try {
        val mr = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
          MediaRecorder(activity)
        } else {
          @Suppress("DEPRECATION")
          MediaRecorder()
        }
        mr.setAudioSource(MediaRecorder.AudioSource.MIC)
        mr.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
        mr.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
        mr.setAudioSamplingRate(16000)
        mr.setAudioEncodingBitRate(32000)
        mr.setAudioChannels(1)
        mr.setOutputFile(outFile.absolutePath)
        mr.prepare()
        mr.start()
        recorder = mr
        recordFile = outFile
        return JSONObject().apply { put("ok", true) }.toString()
      } catch (e: Exception) {
        try { outFile.delete() } catch (_: Exception) {}
        cleanupRecorderLocked()
        return JSONObject().apply {
          put("ok", false)
          put("error", "Could not start microphone: \${e.message ?: "check permissions"}")
        }.toString()
      }
    }
  }

  @JavascriptInterface
  fun stopVoiceRecording(): String {
    synchronized(recLock) {
      val mr = recorder
      val file = recordFile
      recorder = null
      recordFile = null
      if (mr == null || file == null) {
        return JSONObject().apply {
          put("ok", false)
          put("error", "No active recording.")
        }.toString()
      }
      try {
        mr.stop()
      } catch (_: Exception) {
      } finally {
        try { mr.reset() } catch (_: Exception) {}
        try { mr.release() } catch (_: Exception) {}
      }
      return try {
        val bytes = if (file.exists()) file.readBytes() else ByteArray(0)
        file.delete()
        if (bytes.isEmpty()) {
          JSONObject().apply {
            put("ok", false)
            put("error", "No audio captured. Try speaking for at least a second.")
          }.toString()
        } else {
          JSONObject().apply {
            put("ok", true)
            put("mime", "audio/mp4")
            put("base64", Base64.encodeToString(bytes, Base64.NO_WRAP))
          }.toString()
        }
      } catch (e: Exception) {
        try { file.delete() } catch (_: Exception) {}
        JSONObject().apply {
          put("ok", false)
          put("error", "Could not read recorded audio.")
        }.toString()
      }
    }
  }

  @JavascriptInterface
  fun cancelVoiceRecording() {
    synchronized(recLock) {
      cleanupRecorderLocked()
    }
  }

  fun release() {
    synchronized(recLock) {
      cleanupRecorderLocked()
    }
  }

  private fun cleanupRecorderLocked() {
    recorder?.let { mr ->
      try { mr.stop() } catch (_: Exception) {}
      try { mr.reset() } catch (_: Exception) {}
      try { mr.release() } catch (_: Exception) {}
    }
    recorder = null
    recordFile?.let { f ->
      try { f.delete() } catch (_: Exception) {}
    }
    recordFile = null
  }

  @JavascriptInterface
  fun scheduleTimer(id: String, label: String, endAtMs: Double) {
    val end = endAtMs.toLong()
    activity.runOnUiThread {
      val intent = Intent(activity, TimerService::class.java).apply {
        action = TimerService.ACTION_SCHEDULE
        putExtra(TimerService.EXTRA_ID, id)
        putExtra(TimerService.EXTRA_LABEL, label)
        putExtra(TimerService.EXTRA_END_AT, end)
      }
      try {
        ContextCompat.startForegroundService(activity, intent)
      } catch (_: RuntimeException) {
        TimerService.createChannels(activity)
        TimerService.putActiveTimer(activity, id, label, end)
        TimerService.scheduleAlarm(activity, id, label, end)
      }
    }
  }

  @JavascriptInterface
  fun cancelTimer(id: String) {
    activity.runOnUiThread {
      val intent = Intent(activity, TimerService::class.java).apply {
        action = TimerService.ACTION_CANCEL
        putExtra(TimerService.EXTRA_ID, id)
      }
      try {
        activity.startService(intent)
      } catch (_: RuntimeException) {
        TimerService.removeActiveTimer(activity, id)
        TimerService.cancelAlarm(activity, id)
        TimerService.cancelAlertNotification(activity, id)
      }
    }
  }

  @JavascriptInterface
  fun dismissAlert(id: String) {
    activity.runOnUiThread {
      val intent = Intent(activity, TimerService::class.java).apply {
        action = TimerService.ACTION_DISMISS_ALERT
        putExtra(TimerService.EXTRA_ID, id)
      }
      try {
        activity.startService(intent)
      } catch (_: RuntimeException) {
        TimerService.cancelAlertNotification(activity, id)
      }
    }
  }

  @JavascriptInterface
  fun testTimerSound() {
    activity.runOnUiThread {
      val intent = Intent(activity, TimerService::class.java).apply {
        action = TimerService.ACTION_TEST_SOUND
      }
      try {
        activity.startService(intent)
      } catch (_: RuntimeException) {
      }
    }
  }

  @JavascriptInterface
  fun getPermissionStatus(): String {
    val notifications = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      ContextCompat.checkSelfPermission(activity, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED &&
        NotificationManagerCompat.from(activity).areNotificationsEnabled()
    } else {
      NotificationManagerCompat.from(activity).areNotificationsEnabled()
    }
    val alarmManager = activity.getSystemService(Context.ALARM_SERVICE) as? AlarmManager
    val exactAlarms = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      alarmManager?.canScheduleExactAlarms() == true
    } else {
      true
    }
    return JSONObject().apply {
      put("isAndroid", true)
      put("notifications", notifications)
      put("exactAlarms", exactAlarms)
    }.toString()
  }

  @JavascriptInterface
  fun requestNotificationPermission() {
    activity.runOnUiThread {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
        ContextCompat.checkSelfPermission(activity, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
      ) {
        ActivityCompat.requestPermissions(activity, arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1002)
      } else if (!NotificationManagerCompat.from(activity).areNotificationsEnabled()) {
        val intent = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
          putExtra(Settings.EXTRA_APP_PACKAGE, activity.packageName)
        }
        try {
          activity.startActivity(intent)
        } catch (_: RuntimeException) {
        }
      }
    }
  }

  @JavascriptInterface
  fun openExactAlarmSettings() {
    activity.runOnUiThread {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        val intent = Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM).apply {
          data = Uri.parse("package:\${activity.packageName}")
        }
        try {
          activity.startActivity(intent)
        } catch (_: RuntimeException) {
        }
      }
    }
  }

  @JavascriptInterface
  fun drainTimerEvents(): String = TimerService.drainEvents(activity.applicationContext)
}

class MainActivity : TauriActivity() {
  private var activeWebView: WebView? = null
  private var bridge: BeaverAndroidBridge? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    TimerService.createChannels(this)
    val needed = mutableListOf<String>()
    if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
      needed.add(Manifest.permission.RECORD_AUDIO)
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
      ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
    ) {
      needed.add(Manifest.permission.POST_NOTIFICATIONS)
    }
    if (needed.isNotEmpty()) {
      ActivityCompat.requestPermissions(this, needed.toTypedArray(), 1001)
    }
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    activeWebView = webView
    val b = BeaverAndroidBridge(this)
    bridge = b
    webView.addJavascriptInterface(b, "BeaverAndroid")
    TimerService.onTimerEventsChanged = {
      dispatchTimerEvents()
    }
  }

  override fun onResume() {
    super.onResume()
    dispatchTimerEvents()
  }

  override fun onDestroy() {
    bridge?.release()
    bridge = null
    TimerService.onTimerEventsChanged = null
    activeWebView = null
    super.onDestroy()
  }

  private fun dispatchTimerEvents() {
    runOnUiThread {
      activeWebView?.evaluateJavascript(
        "window.dispatchEvent(new CustomEvent('beaver:android-timer-events'));",
        null
      )
    }
  }
}
`;
}

function findFile(dir, targetName) {
  if (!existsSync(dir)) return null;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findFile(full, targetName);
      if (found) return found;
    } else if (entry.name === targetName) {
      return full;
    }
  }
  return null;
}

function main() {
  const androidDir = resolve(process.argv[2] || "src-tauri/gen/android");
  const manifestPath = join(
    androidDir,
    "app",
    "src",
    "main",
    "AndroidManifest.xml",
  );
  if (!existsSync(manifestPath)) {
    throw new Error(`AndroidManifest.xml not found at ${manifestPath}`);
  }
  writeFileSync(
    manifestPath,
    patchManifest(readFileSync(manifestPath, "utf8")),
  );

  const javaDir = join(androidDir, "app", "src", "main", "java");
  const activityPath = findFile(javaDir, "MainActivity.kt");
  if (!activityPath) {
    throw new Error(`MainActivity.kt not found under ${javaDir}`);
  }
  const originalKt = readFileSync(activityPath, "utf8");
  const pkgMatch = originalKt.match(/^\s*package\s+([A-Za-z0-9_.]+)/m);
  if (!pkgMatch) {
    throw new Error("Could not find package declaration in MainActivity.kt");
  }
  const pkg = pkgMatch[1];
  const servicePath = join(dirname(activityPath), "TimerService.kt");
  const receiverPath = join(dirname(activityPath), "TimerAlarmReceiver.kt");
  writeFileSync(servicePath, generateTimerService(pkg));
  writeFileSync(receiverPath, generateTimerAlarmReceiver(pkg));
  writeFileSync(activityPath, patchMainActivity(originalKt));
  console.log(
    `patched ${manifestPath}, ${activityPath}, ${servicePath}, and ${receiverPath}`,
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  main();
}
