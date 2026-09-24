import os
import json
import uuid
import logging
import subprocess
import tempfile
import threading
import concurrent.futures
from typing import List, Dict, Any, Optional
from pydantic import BaseModel, Field
from google import genai
from google.genai import types

from django.conf import settings
from django.core.files.storage import default_storage
from django.db import close_old_connections
from dubbing.models import Character, Dialogue

logger = logging.getLogger(__name__)

class CharacterAnalysis(BaseModel):
    name: str = Field(description="The exact name of the character as provided in the candidate list.")
    gender: Optional[str] = Field(None, description="The character's estimated gender (e.g. 'Male', 'Female').")
    age_range: Optional[str] = Field(None, description="The character's estimated age range (e.g. '25-35').")
    appearance: Optional[str] = Field(None, description="Detailed physical appearance including hair, eyes, skin, facial features.")
    clothing: Optional[str] = Field(None, description="Detailed description of the character's clothing and accessories.")
    personality: Optional[str] = Field(None, description="Estimated personality traits and emotional tendencies.")
    voice_characteristics: Optional[str] = Field(None, description="Vocal qualities, tone, pitch, pace, or accent (if inferable).")
    confidence: Optional[float] = Field(None, description="The confidence score of the analysis (between 0.0 and 1.0).")

class CharacterAnalysisList(BaseModel):
    characters: List[CharacterAnalysis]

def get_video_duration(video_path: str) -> float:
    """Retrieves duration of a local video file using ffprobe."""
    try:
        cmd = [
            "ffprobe", "-v", "error",
            "-show_entries", "format=duration",
            "-of", "default=noprint_wrappers=1:nokey=1",
            video_path
        ]
        res = subprocess.run(cmd, capture_output=True, text=True, check=True)
        return float(res.stdout.strip())
    except Exception as e:
        logger.warning("[Video Profiling] Failed to get video duration using ffprobe: %s. Defaulting to 600.0s.", e)
        return 600.0

def download_video_if_needed(video_path_or_url: str) -> str:
    """Downloads a video file locally if it's a remote URL with explicit timeouts, resumable downloads, progress logging, and retries with backoff."""
    if video_path_or_url.startswith("http://") or video_path_or_url.startswith("https://"):
        import requests
        import time
        import random
        from urllib3.exceptions import HTTPError

        print(f"[VIDEO] Download started for remote video: {video_path_or_url}", flush=True)
        logger.info("[Video Profiling] Downloading remote video: %s", video_path_or_url)
        
        temp_dir = tempfile.gettempdir()
        temp_file_path = os.path.join(temp_dir, f"temp_profiling_{uuid.uuid4().hex}.mp4")
        print(f"[VIDEO] Temp file created: {temp_file_path}", flush=True)
        
        MAX_RETRIES = 5
        downloaded = 0
        total_size = 0
        attempt = 0
        
        while True:
            try:
                headers = {}
                if downloaded > 0:
                    headers['Range'] = f"bytes={downloaded}-"
                    print(f"[VIDEO] Resuming download from byte: {downloaded}...", flush=True)
                
                # Connection timeout: 15s, Read timeout: 300s (5 minutes) for streaming large files robustly
                response = requests.get(video_path_or_url, headers=headers, timeout=(15, 300), stream=True)
                
                if downloaded > 0 and response.status_code == 206:
                    # Server supported Range / Partial Content, open in append mode
                    mode = 'ab'
                    print("[VIDEO] HTTP 206 Partial Content received. Resuming file append mode.", flush=True)
                    # Correctly parse total_size from Content-Range header if present
                    content_range = response.headers.get('content-range')
                    if content_range:
                        try:
                            # e.g., "bytes 10485760-242170907/242170908" -> split on '/' -> '242170908'
                            total_size = int(content_range.split('/')[-1])
                        except Exception:
                            pass
                elif response.status_code == 200:
                    # Fresh download or server did not support range, start from scratch
                    mode = 'wb'
                    downloaded = 0
                    total_size = int(response.headers.get('content-length', 0))
                    print(f"[VIDEO] HTTP 200 OK received. Content length: {total_size} bytes", flush=True)
                else:
                    response.raise_for_status()
                    mode = 'wb'
                
                # Read contents stream
                with open(temp_file_path, mode) as f:
                    for chunk in response.iter_content(chunk_size=32768): # use 32KB chunks for faster throughput
                        if chunk:
                            f.write(chunk)
                            downloaded += len(chunk)
                            # Log progress every 5MB
                            if downloaded % (5 * 1024 * 1024) < 32768:
                                progress_str = f"Downloaded {downloaded}/{total_size} bytes ({(downloaded/total_size*100):.1f}%)" if total_size else f"Downloaded {downloaded} bytes"
                                print(f"[VIDEO] {progress_str}", flush=True)
                                
                # Check if download is complete
                if total_size > 0 and downloaded >= total_size:
                    break
                elif total_size == 0:
                    # If total size was unknown, we successfully reached end of stream
                    break
                    
            except (requests.exceptions.RequestException, HTTPError, IOError) as exc:
                attempt += 1
                if attempt > MAX_RETRIES:
                    print(f"[VIDEO] Error during remote download after {MAX_RETRIES} retries: {exc}", flush=True)
                    logger.error("[Video Profiling] Download failed after %s retries: %s", MAX_RETRIES, exc)
                    # Cleanup if partial file exists
                    if os.path.exists(temp_file_path):
                        try:
                            os.remove(temp_file_path)
                        except OSError:
                            pass
                    raise exc
                
                # Exponential backoff with jitter
                backoff_time = min(30, (2 ** attempt) + random.uniform(0, 1))
                print(f"[VIDEO] Network error encountered: {exc}. Retrying in {backoff_time:.2f} seconds (Attempt {attempt}/{MAX_RETRIES})...", flush=True)
                logger.warning("[Video Profiling] Download warning (Attempt %s/%s): %s. Retrying in %s seconds...", attempt, MAX_RETRIES, exc, backoff_time)
                time.sleep(backoff_time)
                
        file_size = os.path.getsize(temp_file_path)
        print(f"[VIDEO] Download finished. Temp file size: {file_size} bytes", flush=True)
        logger.info("[Video Profiling] Download complete. Size: %s bytes", file_size)
        return temp_file_path
            
    return video_path_or_url

from imageio_ffmpeg import get_ffmpeg_exe

# ... (other imports)

def extract_video_clip(video_path: str, start_time: float, duration: float, output_path: str) -> bool:
    """Extracts a compressed, downscaled video chunk using FFmpeg."""
    print(f"[VIDEO] FFmpeg starting clip extraction for start_time={start_time}s", flush=True)
    try:
        ffmpeg_exe = get_ffmpeg_exe()
        cmd = [
            ffmpeg_exe, "-y",
            "-ss", str(start_time),
            "-t", str(duration),
            "-i", video_path,
            "-vf", "scale=320:-2",
            "-r", "10",
            "-b:v", "150k",
            "-preset", "ultrafast",
            "-ac", "1",
            "-ar", "16000",
            "-b:a", "24k",
            output_path
        ]
        # Run ffmpeg command silently
        subprocess.run(cmd, capture_output=True, check=True)
        success = os.path.exists(output_path) and os.path.getsize(output_path) > 0
        print(f"[VIDEO] FFmpeg completed clip extraction for start_time={start_time}s. Success={success}", flush=True)
        return success
    except Exception as e:
        print(f"[VIDEO] FFmpeg extraction failed for start_time {start_time}s: {e}", flush=True)
        logger.error("[Video Profiling] FFmpeg extraction failed for start_time %s: %s", start_time, e)
        return False

def analyze_chunk(idx: int, start_time: float, end_time: float, local_video_path: str, temp_dir: str, character_names: List[str], api_key: str) -> List[Dict[str, Any]]:
    """Thread worker analyzing a single 5-minute video chunk using Gemini Vision."""
    print(f"[VIDEO] Thread task started for Chunk {idx+1}: start_time={start_time}s, end_time={end_time}s", flush=True)
    
    clip_name = f"chunk_{idx+1}_{uuid.uuid4().hex}.mp4"
    clip_path = os.path.join(temp_dir, clip_name)
    
    duration = end_time - start_time
    if not extract_video_clip(local_video_path, start_time, duration, clip_path):
        print(f"[VIDEO] Failed to extract clip for Chunk {idx+1}", flush=True)
        return []
        
    try:
        client = genai.Client(api_key=api_key)
        
        contents = []
        with open(clip_path, "rb") as f:
            contents.append(
                types.Part.from_bytes(data=f.read(), mime_type="video/mp4")
            )
            
        character_list_str = ", ".join(character_names)
        prompt = (
            "You are enriching an existing dubbing project.\n"
            f"The following characters already exist: {character_list_str}.\n"
            f"Watch ONLY this video chunk (from minute {int(start_time//60)} to minute {int(end_time//60)} of the movie).\n"
            "Return ONLY characters from the list that actually appear or speak in this chunk. "
            "Never invent names. Never rename characters. If unsure or if a character does not appear, omit them entirely.\n"
            "For each visible character in this chunk, fill in their visual and vocal characteristics."
        )
        contents.append(prompt)
        
        response = client.models.generate_content(
            model="gemini-3.5-flash",
            contents=contents,
            config=types.GenerateContentConfig(
                system_instruction=(
                    "You are an expert film analyst and character profiling AI. "
                    "Analyze the provided video chunk and output clean, accurate, and structured visual profiles "
                    "for visible characters conforming strictly to the expected schema."
                ),
                response_mime_type="application/json",
                response_schema=CharacterAnalysisList,
                thinking_config=types.ThinkingConfig(thinking_level="low"),
            ),
                temperature=0.2,
            )
        
        response_text = response.text
        data = json.loads(response_text)
        analysis_list = CharacterAnalysisList(**data)
        
        results = []
        for char_analysis in analysis_list.characters:
            results.append({
                "name": char_analysis.name.strip().upper(),
                "gender": char_analysis.gender,
                "age_range": char_analysis.age_range,
                "appearance": char_analysis.appearance,
                "clothing": char_analysis.clothing,
                "personality": char_analysis.personality,
                "voice_characteristics": char_analysis.voice_characteristics,
                "confidence": char_analysis.confidence or 0.0,
                "chunk_index": idx
            })
            
        print(f"[VIDEO] Chunk {idx+1} analysis successfully completed! Visible characters found: {[r['name'] for r in results]}", flush=True)
        return results
        
    except Exception as e:
        print(f"[VIDEO] Exception occurred during Chunk {idx+1} analysis: {e}", flush=True)
        return []
        
    finally:
        # Clean up chunk mp4
        if os.path.exists(clip_path):
            try:
                os.remove(clip_path)
            except OSError:
                pass

def run_video_profiling(job_asset_id) -> None:
    """Main function executing the AI video character profiling pipeline."""
    print(f"[VIDEO] Thread started for JobAsset ID: {job_asset_id}", flush=True)
    
    # Import inside thread to prevent circular dependency
    from core.models import JobAsset
    
    job_asset = None
    downloaded_temp_video = False
    local_video_path = None
    temp_dir = tempfile.gettempdir()

    try:
        close_old_connections()
        print("[VIDEO] Loading JobAsset from database", flush=True)
        job_asset = JobAsset.objects.get(id=job_asset_id)
        
        api_key = os.environ.get("GEMINI_API_KEY")
        if not api_key:
            err_msg = "GEMINI_API_KEY is not set."
            print(f"[VIDEO] Error: {err_msg}", flush=True)
            logger.error("[Video Profiling] %s", err_msg)
            job_asset.profiling_status = "Failed"
            job_asset.error_log = {"stage": "video_profiling", "message": err_msg}
            job_asset.save(update_fields=["profiling_status", "error_log"])
            return

        print("[VIDEO] Updating status to Running/in-progress")
        # 1. Update status
        if not job_asset.process_data:
            job_asset.process_data = {}
        job_asset.process_data["profiling_status"] = "in-progress"
        job_asset.process_data["profiling_stage"] = "downloading"
        job_asset.profiling_status = "Running"
        job_asset.save(update_fields=["process_data", "profiling_status", "modified"])

        # 2. Resolve local video path
        video_source = None
        if job_asset.source_media_asset_id:
            try:
                video_source = default_storage.path(job_asset.source_media_asset_id)
                print(f"[VIDEO] Video located via default storage path: {video_source}", flush=True)
            except (NotImplementedError, AttributeError):
                raw_url = default_storage.url(job_asset.source_media_asset_id)
                if raw_url.startswith("http://") or raw_url.startswith("https://"):
                    video_source = raw_url
                else:
                    video_source = f"{settings.PUBLIC_BASE_URL.rstrip('/')}/{raw_url.lstrip('/')}"
                print(f"[VIDEO] Video located via storage URL: {video_source}", flush=True)
        else:
            video_source = job_asset.source_media_link
            print(f"[VIDEO] Video located via source media link: {video_source}", flush=True)

        if not video_source:
            err_msg = "No video source found."
            print(f"[VIDEO] Error: {err_msg}", flush=True)
            logger.error("[Video Profiling] %s", err_msg)
            job_asset.process_data["profiling_status"] = "error"
            job_asset.profiling_status = "Failed"
            job_asset.error_log = {"stage": "video_profiling", "message": err_msg}
            job_asset.save(update_fields=["process_data", "profiling_status", "error_log", "modified"])
            return

        # Download remote files to local temp files
        resolved_path = download_video_if_needed(video_source)
        if resolved_path != video_source:
            downloaded_temp_video = True
            print(f"[VIDEO] Remote video downloaded to temp: {resolved_path}", flush=True)
        else:
            print(f"[VIDEO] Local video resolved: {resolved_path}", flush=True)
        local_video_path = resolved_path

        # 2b. Set stage to chunking
        close_old_connections()
        job_asset.refresh_from_db()
        if not job_asset.process_data:
            job_asset.process_data = {}
        job_asset.process_data["profiling_stage"] = "chunking"
        job_asset.save(update_fields=["process_data", "modified"])

        # 3. Retrieve Characters & names
        db_characters = list(Character.objects.filter(job_asset=job_asset))
        print(f"[VIDEO] Characters loaded from database: {len(db_characters)}", flush=True)
        if not db_characters:
            print("[VIDEO] No characters found in database for this JobAsset. Exiting cleanly.", flush=True)
            job_asset.process_data["profiling_status"] = "done"
            job_asset.profiling_status = "Completed"
            job_asset.save(update_fields=["process_data", "profiling_status", "modified"])
            return

        character_names = [c.name.strip().upper() for c in db_characters]
        print(f"[VIDEO] Target character names (ONLY valid identities): {character_names}", flush=True)

        # 4. Chunk splitting strategy
        duration = get_video_duration(local_video_path)
        print(f"[VIDEO] Total movie duration determined: {duration} seconds.", flush=True)
        
        # Split movie into 5-minute chunks (300 seconds)
        chunk_duration = 300.0
        chunks = []
        current_time = 0.0
        while current_time < duration:
            end_time = min(current_time + chunk_duration, duration)
            chunks.append((current_time, end_time))
            current_time += chunk_duration
            
        print(f"[VIDEO] Splitting movie into {len(chunks)} 5-minute chunks for analysis...", flush=True)
        
        # Save initial progress stats
        job_asset.process_data["total_chunks"] = len(chunks)
        job_asset.process_data["processed_chunks"] = 0
        job_asset.process_data["profiling_stage"] = "analyzing"
        job_asset.save(update_fields=["process_data", "modified"])

        # Parallel chunk analysis with ThreadPoolExecutor (max 5 parallel tasks)
        all_chunk_results = []
        processed_count = 0
        with concurrent.futures.ThreadPoolExecutor(max_workers=5) as executor:
            future_to_chunk = {
                executor.submit(
                    analyze_chunk, idx, start, end, local_video_path, temp_dir, character_names, api_key
                ): idx
                for idx, (start, end) in enumerate(chunks)
            }
            
            for future in concurrent.futures.as_completed(future_to_chunk):
                idx = future_to_chunk[future]
                try:
                    chunk_results = future.result()
                    all_chunk_results.extend(chunk_results)
                    processed_count += 1
                    
                    # Live chunk progress DB write
                    close_old_connections()
                    job_asset.refresh_from_db()
                    if not job_asset.process_data:
                        job_asset.process_data = {}
                    job_asset.process_data["processed_chunks"] = processed_count
                    job_asset.save(update_fields=["process_data", "modified"])
                    
                    print(f"[VIDEO] Chunk {idx+1} processing successfully completed and retrieved. Progress: {processed_count}/{len(chunks)} chunks.", flush=True)
                except Exception as exc:
                    print(f"[VIDEO] Chunk {idx+1} generated an exception: {exc}", flush=True)
                    logger.error("[Video Profiling] Chunk %s exception: %s", idx+1, exc)

        # Group chunk findings by character name
        character_observations = {}
        for res in all_chunk_results:
            name = res["name"].strip().upper()
            if name not in character_observations:
                character_observations[name] = []
            character_observations[name].append(res)

        # 5. Merge results and update database
        print("[VIDEO] Merging chunk findings and updating character records in the database...", flush=True)
        close_old_connections()
        updated_count = 0
        
        for char in db_characters:
            char_name = char.name.strip().upper()
            obs_list = character_observations.get(char_name, [])
            
            if not obs_list:
                print(f"[VIDEO] Character '{char.name}' was not detected in any video chunk.", flush=True)
                char.visible_in_video = False
                char.save()
                continue
                
            print(f"[VIDEO] Merging {len(obs_list)} chunk observations for character: {char.name}", flush=True)
            print(f"[VIDEO] Merging AI profiling details into existing Character record: '{char.name}' (No new character created)", flush=True)
            
            # Merging Strategy:
            # - Prefer highest confidence for gender, age, and video confidence.
            best_conf_obs = max(obs_list, key=lambda x: x.get("confidence", 0.0))
            
            # - Prefer most detailed (longest string) appearance description.
            best_appearance_obs = max(obs_list, key=lambda x: len(x.get("appearance") or ""))
            
            # - Prefer latest (highest chunk index / timestamp) clothing, personality, voice.
            latest_obs_list = sorted(obs_list, key=lambda x: x["chunk_index"], reverse=True)
            
            latest_clothing = None
            for o in latest_obs_list:
                if o.get("clothing"):
                    latest_clothing = o["clothing"]
                    break
                    
            latest_personality = None
            for o in latest_obs_list:
                if o.get("personality"):
                    latest_personality = o["personality"]
                    break
                    
            latest_voice = None
            for o in latest_obs_list:
                if o.get("voice_characteristics"):
                    latest_voice = o["voice_characteristics"]
                    break

            # Write values safely (preserving existing good values if any fallback occurs)
            char.gender = best_conf_obs.get("gender") or char.gender
            char.age_range = best_conf_obs.get("age_range") or char.age_range
            char.personality = latest_personality or best_conf_obs.get("personality") or char.personality
            
            char.appearance = best_appearance_obs.get("appearance") or char.appearance or best_conf_obs.get("appearance")
            char.clothing = latest_clothing or best_conf_obs.get("clothing")
            char.voice_characteristics = latest_voice or best_conf_obs.get("voice_characteristics")
            char.video_confidence = best_conf_obs.get("confidence")
            char.visible_in_video = True
            
            char.save()
            print(f"[VIDEO] Saved successfully: {char.name}", flush=True)
            updated_count += 1

        print(f"[VIDEO] Profiling complete. Enriched {updated_count} of {len(db_characters)} characters.", flush=True)

        # 6. Update status to done
        close_old_connections()
        job_asset.process_data["profiling_status"] = "done"
        job_asset.profiling_status = "Completed"
        job_asset.save(update_fields=["process_data", "profiling_status", "modified"])

    except Exception as exc:
        print(f"[VIDEO] Exception occurred during profiling thread: {exc}", flush=True)
        logger.exception("[Video Profiling] Pipeline failed with error")
        if job_asset:
            try:
                close_old_connections()
                job_asset.process_data["profiling_status"] = "error"
                job_asset.profiling_status = "Failed"
                job_asset.error_log = {"stage": "video_profiling", "message": str(exc)}
                job_asset.save(update_fields=["process_data", "profiling_status", "error_log", "modified"])
            except Exception as db_exc:
                print(f"[VIDEO] Failed to save error status to database: {db_exc}", flush=True)
            
    finally:
        # Clean up local video copy if we downloaded it
        if downloaded_temp_video and local_video_path and os.path.exists(local_video_path):
            try:
                os.remove(local_video_path)
            except OSError:
                pass

def start_profiling_job(job_asset) -> None:
    """Spawns a background thread to execute the character profiling process."""
    print(f"[VIDEO] Spawning background thread for JobAsset ID: {job_asset.id}", flush=True)
    thread = threading.Thread(target=run_video_profiling, args=(job_asset.id,), daemon=True)
    thread.start()
