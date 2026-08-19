import azure.functions as func
import json

from parser_service import parse_script
from routes import ParseRequest

app = func.FunctionApp(http_auth_level=func.AuthLevel.ANONYMOUS)

@app.route(route="parse", methods=["POST"])
async def parse(req: func.HttpRequest) -> func.HttpResponse:
    try:
        body = req.get_json()

        request = ParseRequest(**body)

        result = await parse_script(request)

        return func.HttpResponse(
            body=result.model_dump_json(),
            mimetype="application/json",
            status_code=200,
        )

    except Exception as e:
        return func.HttpResponse(
            str(e),
            status_code=500,
        )