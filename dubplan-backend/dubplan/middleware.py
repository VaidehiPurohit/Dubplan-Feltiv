import json

class DebugAuthCSRFMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        if request.path.startswith('/api/'):
            print("\n================== DEBUG REQUEST START ==================")
            print(f"Path: {request.path}")
            print(f"Method: {request.method}")
            print(f"Cookies in request: {list(request.COOKIES.keys())}")
            print(f"sessionid cookie value exists: {'sessionid' in request.COOKIES}")
            print(f"csrftoken cookie value exists: {'csrftoken' in request.COOKIES}")
            print(f"X-CSRFToken header: {request.headers.get('X-CSRFToken') or request.META.get('HTTP_X_CSRFTOKEN')}")
            
            user = getattr(request, 'user', None)
            if user:
                print(f"request.user: {user}")
                print(f"request.user.is_authenticated: {user.is_authenticated}")
                try:
                    print(f"request.user.role: {user.role_map.role_type.code}")
                except Exception:
                    print("request.user.role: None/AttributeError")
            else:
                print("request.user is NOT set on request.")
            print("=========================================================\n")

        response = self.get_response(request)

        if request.path.startswith('/api/') and response.status_code == 403:
            print("\n================== DEBUG 403 RESPONSE ==================")
            print(f"Path: {request.path}")
            print(f"Method: {request.method}")
            print(f"Response status: 403 Forbidden")
            try:
                content = response.content.decode('utf-8')
                print(f"Response content: {content}")
            except Exception as e:
                print(f"Could not read response content: {e}")
            print("========================================================\n")

        return response
