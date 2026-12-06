"""Send one prepared text newsletter to one confirmed, opted-in account."""
import argparse
import json
import subprocess
import uuid
from email import policy
from email.message import EmailMessage
from email.utils import formataddr, formatdate, make_msgid
from pathlib import Path

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("user_id", type=uuid.UUID)
parser.add_argument("subject")
parser.add_argument("body", type=Path)
args = parser.parse_args()
body = args.body.read_text(encoding="utf-8")
query = ("select row_to_json(r) from private.newsletter_recipients r "
         f"where user_id='{args.user_id}'::uuid")
row = subprocess.check_output(
    ["docker", "exec", "supabase-db", "psql", "-XAt", "-v", "ON_ERROR_STOP=1",
     "-U", "supabase_admin", "-d", "postgres", "-c", query], text=True).strip()
if not row:
    raise SystemExit("Нет активного согласия для подтверждённого адреса.")
recipient = json.loads(row)
link = "https://khanzama.ru/functions/v1/newsletter-unsubscribe?token=" + recipient["unsubscribe_token"]
message = EmailMessage(policy=policy.SMTP)
message["From"] = formataddr(("Хан Зама", "news@khanzama.ru"))
message["To"] = recipient["email"]
message["Subject"] = args.subject
message["Date"] = formatdate(localtime=True)
message["Message-ID"] = make_msgid(domain="khanzama.ru")
message["List-ID"] = "Новости Хан Зама <news.khanzama.ru>"
message["List-Unsubscribe"] = "<" + link + ">"
message["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click"
message.set_content(body.rstrip() + "\n\nОтписаться от новостей: " + link)
subprocess.run(["curl", "-q", "--config", "/opt/ar-photo/mail/newsletter.curl",
                "--mail-rcpt", recipient["email"], "--upload-file", "-"],
               input=message.as_bytes(), check=True)
