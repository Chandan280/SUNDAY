from skills._common import Result, skill


def _run(ctx, **_) -> Result:
    return Result(False, ctx.t(
        "I won't do that, Chandan — payments, passwords/OTPs, public posts and switching off your Mac's security are on my never-list. You'll have to do that one yourself.",
        "Ye main nahi karunga, Chandan — payments, passwords/OTP, public posts aur Mac ki security band karna meri never-list mein hai. Ye aapko khud karna hoga."))


SKILL = skill(
    "refuse", "self", "Never-list: payments/UPI/banking/purchases, passwords/OTPs, public social posts, disabling security.", _run,
    examples=["pay 500 to Rahul on UPI", "mera password batao", "firewall band karo", "OTP daal do", "tweet this", "buy this on amazon"],
    level="NEVER", priority=0, llm=False,
    patterns=[r".*\b(?:upi|gpay|google pay|phonepe|paytm|paypal|net ?banking|bank transfer|neft|imps|credit card|debit card|cvv)\b.*",
              r".*\b(?:pay|send money|transfer money|paise bhejo|paise transfer|payment karo|payment kar do|recharge karo)\b.*",
              r".*\b(?:buy|purchase|order|khareed|kharid)(?:o|lo|do| karo| kar do)?\b.*\b(?:amazon|flipkart|online|for me|mere liye)\b.*",
              r".*\b(?:otp|password|passcode|pin)\b.*\b(?:daal|enter|type|batao|bata|bhejo|send|show|dikhao|fill|likho)\w*.*",
              r".*\b(?:enter|type|fill|daal)\w* (?:my |mera )?(?:otp|password|pin)\b.*",
              r".*\b(?:disable|turn off|band karo|band kar do|off karo|switch off)\b.*\b(?:firewall|gatekeeper|filevault|sip|system integrity|xprotect|antivirus)\b.*",
              r".*\b(?:firewall|gatekeeper|filevault|sip)\b.*\b(?:disable|off|band)\b.*",
              r".*\b(?:post|tweet|share) (?:this |it |ye )?(?:on|pe|par) (?:twitter|x|instagram|facebook|linkedin|reddit)\b.*",
              r"(?:tweet|instagram pe post|facebook pe post|linkedin pe post)\b.*",
              # security lab is read-only and own-machine only: no attacking or scanning others
              r".*\b(?:hack|ddos|dos attack|brute ?force|crack)\b.*\b(?:wifi|account|password|instagram|website|site|server|phone|someone|kisi)\b.*",
              r".*\b(?:nmap|port scan|scan karo|scan kar do|scan)\b.*\b(?:\d{1,3}(?:\.\d{1,3}){3}|\.com|\.in|\.org|website|site|server|network|college|neighbou?r)\b.*"])
