from django.http import JsonResponse


class JsonOnlyWrites:
    """
    Cross-site request protection for a cookie-authenticated JSON API. Session cookies are
    SameSite=Lax, and every write with a body must be JSON: a plain HTML form on another site
    can't send that without a CORS preflight, which this API never grants.
    """

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        if request.method in ("POST", "PUT", "PATCH", "DELETE"):
            has_body = int(request.META.get("CONTENT_LENGTH") or 0) > 0
            ctype = request.META.get("CONTENT_TYPE", "")
            if has_body and not ctype.startswith("application/json"):
                return JsonResponse({"error": "unsupported_media_type", "message": "Send JSON."}, status=415)
        return self.get_response(request)
