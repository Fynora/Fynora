#!/bin/sh
# Fills alertmanager.yml's placeholders from the environment, writes the SMTP password to its own
# file, checks the result, and starts Alertmanager.
#
# WHY A SCRIPT
# ------------
# Alertmanager does not expand environment variables in its config. The recipient address is
# personal and the SMTP password is a credential, and this repository is public, so neither can be
# written into alertmanager.yml. This script is where they come in.
#
# WHY IT REFUSES TO START ON A BAD VALUE
# --------------------------------------
# Started without a recipient or a password, Alertmanager would come up healthy, accept every alert
# from Prometheus, and fail to deliver each one. That is exactly the silent state this service
# exists to end. Exiting here turns a missing variable into a crashed deploy that someone sees.
set -eu

TEMPLATE=/etc/alertmanager/alertmanager.yml
RENDERED=/etc/alertmanager/rendered.yml

fail() {
  echo "entrypoint: $1" >&2
  exit 1
}

# Every value is substituted into a double-quoted YAML string by sed with | as its delimiter, so
# those characters (and the backslash and newline that would escape them) are refused rather than
# escaped. None of them belongs in an email address or a host:port.
check_value() {
  name=$1
  value=$2
  case "$value" in
    *'"'*|*'|'*|*'&'*|*'\'*) fail "$name contains a character that is not allowed (\" | & \\)" ;;
  esac
  if [ "$(printf '%s' "$value" | wc -l)" -ne 0 ]; then
    fail "$name contains a line break"
  fi
}

[ -n "${ALERT_EMAIL_TO:-}" ] || fail "ALERT_EMAIL_TO is not set; refusing to start an Alertmanager that cannot deliver"
[ -n "${ALERT_EMAIL_FROM:-}" ] || fail "ALERT_EMAIL_FROM is not set"
[ -n "${ALERT_SMTP_SMARTHOST:-}" ] || fail "ALERT_SMTP_SMARTHOST is not set"

ALERT_SMTP_USERNAME=${ALERT_SMTP_USERNAME:-}
ALERT_SMTP_PASSWORD=${ALERT_SMTP_PASSWORD:-}
ALERT_SMTP_REQUIRE_TLS=${ALERT_SMTP_REQUIRE_TLS:-true}

# A username with no password would fail authentication on every send. The reverse is the local
# stack's case: its mail catcher takes no credentials at all.
if [ -n "$ALERT_SMTP_USERNAME" ] && [ -z "$ALERT_SMTP_PASSWORD" ]; then
  fail "ALERT_SMTP_USERNAME is set but ALERT_SMTP_PASSWORD is not"
fi

case "$ALERT_SMTP_REQUIRE_TLS" in
  true|false) ;;
  *) fail "ALERT_SMTP_REQUIRE_TLS must be true or false" ;;
esac

check_value ALERT_EMAIL_TO "$ALERT_EMAIL_TO"
check_value ALERT_EMAIL_FROM "$ALERT_EMAIL_FROM"
check_value ALERT_SMTP_SMARTHOST "$ALERT_SMTP_SMARTHOST"
check_value ALERT_SMTP_USERNAME "$ALERT_SMTP_USERNAME"

# The heartbeat address is optional, so that this service still starts where no outside monitor has
# been registered yet. When it is set it must be an https address: the request carries nothing
# secret, but the address itself is what keeps the heartbeat alive.
ALERT_WATCHDOG_URL=${ALERT_WATCHDOG_URL:-}
if [ -n "$ALERT_WATCHDOG_URL" ]; then
  if [ "$(printf '%s' "$ALERT_WATCHDOG_URL" | wc -l)" -ne 0 ]; then
    fail "ALERT_WATCHDOG_URL contains a line break"
  fi
  case "$ALERT_WATCHDOG_URL" in
    https://?*) ;;
    *) fail "ALERT_WATCHDOG_URL must start with https://" ;;
  esac
  case "$ALERT_WATCHDOG_URL" in
    *' '*) fail "ALERT_WATCHDOG_URL contains a space" ;;
  esac
fi

umask 077
printf '%s' "$ALERT_SMTP_PASSWORD" > /etc/alertmanager/smtp-password

sed -e "s|__ALERT_EMAIL_TO__|${ALERT_EMAIL_TO}|" \
    -e "s|__ALERT_EMAIL_FROM__|${ALERT_EMAIL_FROM}|" \
    -e "s|__ALERT_SMTP_SMARTHOST__|${ALERT_SMTP_SMARTHOST}|" \
    -e "s|__ALERT_SMTP_USERNAME__|${ALERT_SMTP_USERNAME}|" \
    -e "s|__ALERT_SMTP_REQUIRE_TLS__|${ALERT_SMTP_REQUIRE_TLS}|" \
    "$TEMPLATE" > "$RENDERED"

# The address goes into its own file, like the SMTP password, and is never substituted into the
# config. Without one, the three marked lines are removed and the watchdog receiver is left empty.
if [ -n "$ALERT_WATCHDOG_URL" ]; then
  printf '%s' "$ALERT_WATCHDOG_URL" > /etc/alertmanager/watchdog-url
else
  echo "entrypoint: ALERT_WATCHDOG_URL is not set; the Watchdog heartbeat is not being sent anywhere, so nothing will notice if Prometheus or Alertmanager stops" >&2
  sed -i '/# watchdog-webhook$/d' "$RENDERED"
fi
if grep -q '# watchdog-webhook$' "$RENDERED" && [ -z "$ALERT_WATCHDOG_URL" ]; then
  fail "the watchdog webhook lines were not removed although ALERT_WATCHDOG_URL is not set"
fi

if grep -q "__ALERT_" "$RENDERED"; then
  fail "a placeholder in alertmanager.yml was left unfilled"
fi

# Check the rendered file too, not only the template: a bad address fails here, at startup, rather
# than at the first alert.
/bin/amtool check-config "$RENDERED" > /dev/null || fail "the rendered config does not validate"

exec /bin/alertmanager "$@"
