"""
Django settings for dubplan project.

This is a standalone project that mirrors the model/app conventions of
Feltiv's production backend ("Panther") so that a later merge is a small,
well-defined step rather than a redesign. See:
  C:\\Users\\Dell\\.claude\\plans\\c-users-dell-downloads-dubplan-architec-swift-perlis.md
"""

import environ
import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent

env = environ.Env(
    DEBUG=(bool, True),
)
env_file = BASE_DIR / ".env"
if env_file.exists():
    environ.Env.read_env(str(env_file))

SECRET_KEY = env("SECRET_KEY", default="django-insecure-dubplan-dev-key-change-in-prod")

DEBUG = env.bool("DEBUG", default=False)

ALLOWED_HOSTS = env.list("ALLOWED_HOSTS", default=["*"])


# Application definition

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",

    "corsheaders",
    "django_extensions",
    "rest_framework",
    "django_filters",

    "account",
    "internal",
    "core",
    "dubbing",
    "storages",
]

MIDDLEWARE = [
    "corsheaders.middleware.CorsMiddleware",
    "django.middleware.security.SecurityMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "dubplan.urls"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.debug",
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

WSGI_APPLICATION = "dubplan.wsgi.application"


# Database
# Production/intended target is PostgreSQL, matching Panther, configured via
# DATABASE_URL (e.g. postgresql://user:pass@host:5432/dbname) or the
# individual DB_* vars below. When neither is set, this falls back to a local
# sqlite3 file purely for zero-config local development/verification in this
# standalone repo — NOT a deviation in the schema/model design, only in which
# engine runs it locally. Set DATABASE_URL (or DB_*) to run against real
# Postgres, as the plan intends.
if env("DATABASE_URL", default=None):
    DATABASES = {"default": env.db("DATABASE_URL")}
elif env("DB_NAME", default=None):
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.postgresql",
            "NAME": env("DB_NAME"),
            "USER": env("DB_USER", default="postgres"),
            "PASSWORD": env("DB_PASSWORD", default=""),
            "HOST": env("DB_HOST", default="localhost"),
            "PORT": env("DB_PORT", default="5432"),
            "OPTIONS": {
                "sslmode": "require",
            },
        }
    }
else:
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.sqlite3",
            "NAME": BASE_DIR / "db.sqlite3",
        }
    }


AUTH_USER_MODEL = "account.User"

# Password validation
AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator"},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]


# Internationalization
LANGUAGE_CODE = "en-us"
TIME_ZONE = "UTC"
USE_I18N = True
USE_TZ = True


# Static files
STATIC_URL = "static/"

# Uploaded scripts/media — local disk for now (decision: keep dev/local setup
# simple; swap for cloud storage — S3/Azure Blob — at production deploy time
# without changing the upload view's contract).
DEFAULT_FILE_STORAGE = "storages.backends.azure_storage.AzureStorage"

AZURE_ACCOUNT_NAME = env("AZURE_ACCOUNT_NAME", default="")
AZURE_ACCOUNT_KEY = env("AZURE_ACCOUNT_KEY", default="")
AZURE_CONTAINER = env("AZURE_CONTAINER", default="media")
AZURE_CONNECTION_STRING = env("AZURE_CONNECTION_STRING", default="")
AZURE_URL_EXPIRATION_SECS = 86400

MEDIA_URL = (
    f"https://{AZURE_ACCOUNT_NAME}.blob.core.windows.net/{AZURE_CONTAINER}/"
)

import sys
if "test" in sys.argv:
    DEFAULT_FILE_STORAGE = "django.core.files.storage.FileSystemStorage"
    MEDIA_URL = "/media/"
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.sqlite3",
            "NAME": BASE_DIR / "db_test.sqlite3",
        }
    }

# Base URL used to build absolute links back to uploaded files (JobAsset's
# *_link fields are URLField, so relative paths won't validate — the upload
# view needs a scheme+host to build a real URL). Override in production.
PUBLIC_BASE_URL = env("PUBLIC_BASE_URL", default="http://localhost:8000")

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# Every model PK is a Hashid (opaque, non-sequential), mirroring Panther's
# HashIDModel convention. This salt is intentionally distinct from Panther's
# real salt — decide at merge time whether to re-salt or re-import rows.
HASHID_FIELD_SALT = env("HASHID_FIELD_SALT", default="dubplan-standalone-dev-salt-change-me")

REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": (
        "rest_framework.authentication.SessionAuthentication",
    ),
    # TEMP: no auth/tenancy this pass (see plan doc). Swap for a real
    # authentication/permission scheme when merging with Panther.
    "DEFAULT_PERMISSION_CLASSES": (
        "rest_framework.permissions.IsAuthenticated",
    ),
    "DEFAULT_FILTER_BACKENDS": (
        "django_filters.rest_framework.DjangoFilterBackend",
    ),
}

CORS_ALLOW_CREDENTIALS = True
CORS_ALLOWED_ORIGINS = [
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "https://dev-content-analyser-webapp-cjh4gjckg0f8gmar.centralindia-01.azurewebsites.net",
    "https://purple-meadow-0c8294700.6.azurestaticapps.net",
]
CSRF_TRUSTED_ORIGINS = [
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:8000",
    "http://127.0.0.1:8000",
    "https://dev-content-analyser-webapp-cjh4gjckg0f8gmar.centralindia-01.azurewebsites.net",
    "https://purple-meadow-0c8294700.6.azurestaticapps.net",
]


CSRF_COOKIE_SECURE = env.bool("CSRF_COOKIE_SECURE", default=not DEBUG or "WEBSITE_HOSTNAME" in os.environ)
SESSION_COOKIE_SECURE = env.bool("SESSION_COOKIE_SECURE", default=not DEBUG or "WEBSITE_HOSTNAME" in os.environ)

SESSION_COOKIE_SAMESITE = env.str("SESSION_COOKIE_SAMESITE", default="None" if SESSION_COOKIE_SECURE else "Lax")
CSRF_COOKIE_SAMESITE = env.str("CSRF_COOKIE_SAMESITE", default="None" if CSRF_COOKIE_SECURE else "Lax")

SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
# HTTP base URL of the existing python_parser FastAPI microservice (untouched,
# reused as-is per the plan).
PYTHON_PARSER_URL = env(
    "PYTHON_PARSER_URL",
    default="https://dev-content-analyser-file-processing.azurewebsites.net/api",
)
if "localhost:8000" in PYTHON_PARSER_URL or "127.0.0.1:8000" in PYTHON_PARSER_URL:
    PYTHON_PARSER_URL = "http://localhost:8001"

# Feltiv External Transcription API Settings
FELTIV_TRANSCRIPTION_ENABLED = env.bool("FELTIV_TRANSCRIPTION_ENABLED", default=False)
FELTIV_TRANSCRIPTION_API_URL = env(
    "FELTIV_TRANSCRIPTION_API_URL",
    default="",
)
FELTIV_API_URL = env(
    "FELTIV_API_URL",
    default="",
)
FELTIV_TOKEN = env(
    "FELTIV_TOKEN",
    default="",
)

# Explicit Development Server Request Logging
LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "formatters": {
        "django.server": {
            "()": "django.utils.log.ServerFormatter",
            "format": "[{server_time}] {message}",
            "style": "{",
        }
    },
    "handlers": {
        "django.server": {
            "level": "INFO",
            "class": "logging.StreamHandler",
            "formatter": "django.server",
        },
    },
    "loggers": {
        "django.server": {
            "handlers": ["django.server"],
            "level": "INFO",
            "propagate": False,
        },
    },
}
