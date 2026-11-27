class SecurityHeaders:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        response = self.get_response(request)
        response["Referrer-Policy"] = "same-origin"
        response["Permissions-Policy"] = "geolocation=(self), camera=(), microphone=()"
        response["Content-Security-Policy"] = (
            "default-src 'self'; img-src 'self' data: blob: https://tile.openstreetmap.org; style-src 'self' 'unsafe-inline'; script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'"
        )
        if request.path.startswith(("/api/", "/reports/")):
            response["Cache-Control"] = "no-store"
        return response
