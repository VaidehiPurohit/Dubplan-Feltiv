import azure.functions as func
import json
import logging
import traceback

from parser_service import parse_script
from routes import ParseRequest

app = func.FunctionApp(http_auth_level=func.AuthLevel.ANONYMOUS)

@app.route(route="parse", methods=["POST"])
async def parse(req: func.HttpRequest) -> func.HttpResponse:
    logging.info("[Azure Function] parse triggered.")
    print("[Azure Function] parse triggered.")
    try:
        body = req.get_json()
        logging.info(f"[Azure Function] Request body: {body}")
        print(f"[Azure Function] Request body: {body}")

        request = ParseRequest(**body)

        result = await parse_script(request)

        return func.HttpResponse(
            body=result.model_dump_json(),
            mimetype="application/json",
            status_code=200,
        )

    except Exception as e:
        tb_str = traceback.format_exc()
        logging.error(f"[Azure Function] Exception during execution:\n{tb_str}")
        print(f"[Azure Function] Exception during execution:\n{tb_str}")
        traceback.print_exc()
        
        # Return structured JSON error
        err_response = {
            "error": str(e),
            "traceback": tb_str
        }
        return func.HttpResponse(
            body=json.dumps(err_response),
            mimetype="application/json",
            status_code=500,
        )