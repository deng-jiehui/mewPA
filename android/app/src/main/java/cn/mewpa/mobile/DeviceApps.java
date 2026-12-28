package cn.mewpa.mobile;

import android.content.Intent;
import android.net.Uri;
import android.provider.CalendarContract;

import org.json.JSONObject;

/** 根据受限字段构造系统草稿；不接收外部 Intent、包名或跳转 URI。 */
final class DeviceApps {
    static Intent draft(JSONObject args) throws Exception {
        String kind = args.getString("kind");
        if ("calendar".equals(kind)) {
            long start = args.getLong("start");
            long end = args.getLong("end");
            String title = args.getString("title").trim();
            String place = args.optString("location");
            if (start < 0 || start > 253402214400000L || end <= start || end - start > 86400000L
                    || title.isEmpty() || title.length() > 150 || place.length() > 250) {
                throw new IllegalArgumentException();
            }
            return new Intent(Intent.ACTION_INSERT, CalendarContract.Events.CONTENT_URI)
                    .putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, start)
                    .putExtra(CalendarContract.EXTRA_EVENT_END_TIME, end)
                    .putExtra(CalendarContract.Events.TITLE, title)
                    .putExtra(CalendarContract.Events.EVENT_LOCATION, place);
        }
        if ("map".equals(kind)) {
            String location = args.getString("destination").trim();
            if (location.isEmpty() || location.length() > 250) throw new IllegalArgumentException();
            String query = Uri.encode(location);
            String provider = args.optString("provider");
            String uri;
            if ("google".equals(provider)) {
                uri = "https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=" + query;
            } else if ("amap".equals(provider)) {
                uri = "https://uri.amap.com/search?keyword=" + query + "&src=mewPA&callnative=1";
            } else {
                uri = "geo:0,0?q=" + query;
            }
            return new Intent(Intent.ACTION_VIEW, Uri.parse(uri));
        }
        String to = args.optString("to").trim();
        String body = args.getString("body");
        if (!WebPolicy.recipient(kind, to) || body.trim().isEmpty() || body.length() > 3000) {
            throw new IllegalArgumentException();
        }
        if ("sms".equals(kind)) {
            return new Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:" + Uri.encode(to, "+")))
                    .putExtra("sms_body", body);
        }
        String subject = args.optString("subject");
        if (subject.length() > 160 || subject.contains("\n") || subject.contains("\r")) {
            throw new IllegalArgumentException();
        }
        return new Intent(Intent.ACTION_SENDTO, Uri.parse("mailto:" + Uri.encode(to, "@+.-")))
                .putExtra(Intent.EXTRA_EMAIL, to.isEmpty() ? new String[]{} : new String[]{to})
                .putExtra(Intent.EXTRA_SUBJECT, subject)
                .putExtra(Intent.EXTRA_TEXT, body);
    }

    private DeviceApps() {}
}
