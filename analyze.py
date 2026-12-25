import json
import sys
from pathlib import Path

import cv2
import numpy as np
from huggingface_hub import hf_hub_download
from ultralytics import YOLO


BASE_DIR = Path(__file__).resolve().parent
IMAGE_PATH = BASE_DIR / "test.jpg"
OUTPUT_PATH = BASE_DIR / "result.jpg"
HF_REPO_ID = "kendrickfff/waste-classification-yolov8-ken"
MODEL_FILENAME = "yolov8n-waste-12cls-best.pt"
LOCAL_MODEL_PATH = BASE_DIR / MODEL_FILENAME
DEFAULT_CONF = 0.35
OVERRIDE_LABEL = "Litter"

_MODEL: YOLO | None = None


def get_model_path() -> Path:
    """Return local path to waste-detection weights, downloading from Hugging Face if missing."""
    if LOCAL_MODEL_PATH.exists():
        return LOCAL_MODEL_PATH

    downloaded = hf_hub_download(
        repo_id=HF_REPO_ID,
        filename=MODEL_FILENAME,
        local_dir=str(BASE_DIR),
    )
    return Path(downloaded)


def get_model() -> YOLO:
    """Load and cache the YOLO waste-detection model."""
    global _MODEL
    if _MODEL is None:
        _MODEL = YOLO(str(get_model_path()))
    return _MODEL


def calculate_cleanliness_score(item_count: int, area_percent: float) -> tuple[int, str]:
    """Calculate a 0-100 cleanliness score and status from detection count and coverage."""
    count_penalty = item_count * 5
    area_penalty = area_percent * 1.5
    score = max(0, min(100, round(100 - (count_penalty + area_penalty))))

    if score >= 80:
        status = "Clean"
    elif score >= 45:
        status = "Needs Attention"
    else:
        status = "Critical"

    return score, status


def analyze_image(
    image_path: str | Path,
    output_path: str | Path,
    conf: float = DEFAULT_CONF,
) -> dict:
    """Run waste detection on an image, save the annotated output, and return summary metrics."""
    src_path = Path(image_path)
    dst_path = Path(output_path)

    if not src_path.exists():
        raise FileNotFoundError(f"Input image not found: {src_path}")

    image = cv2.imread(str(src_path))
    if image is None:
        raise ValueError(f"Failed to decode image: {src_path}")

    height, width = image.shape[:2]
    total_area = height * width

    model = get_model()
    result = model(image, conf=conf, verbose=False)[0]

    boxes = result.boxes
    item_count = len(boxes) if boxes is not None else 0

    detections = []
    # Use a boolean mask so overlapping boxes are not double-counted
    coverage_mask = np.zeros((height, width), dtype=bool)
    if boxes is not None and item_count > 0:
        xyxy_list = boxes.xyxy.cpu().numpy()
        conf_list = boxes.conf.cpu().numpy()

        for box, box_conf in zip(xyxy_list, conf_list):
            x1, y1, x2, y2 = box
            x1 = max(0, min(width, int(round(x1))))
            y1 = max(0, min(height, int(round(y1))))
            x2 = max(0, min(width, int(round(x2))))
            y2 = max(0, min(height, int(round(y2))))
            if x2 > x1 and y2 > y1:
                coverage_mask[y1:y2, x1:x2] = True

            detections.append(
                {
                    "label": OVERRIDE_LABEL,
                    "confidence": round(float(box_conf), 2),
                }
            )

        detections.sort(key=lambda item: item["confidence"], reverse=True)

    covered_area = int(coverage_mask.sum())
    area_percent = round((covered_area / total_area) * 100, 2) if total_area > 0 else 0.0

    score, status = calculate_cleanliness_score(item_count, area_percent)

    result.names = {class_id: OVERRIDE_LABEL for class_id in result.names}
    annotated_image = result.plot()
    dst_path.parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(dst_path), annotated_image)

    return {
        "model": f"{HF_REPO_ID}/{MODEL_FILENAME}",
        "conf_threshold": conf,
        "item_count": item_count,
        "area_percent": area_percent,
        "score": score,
        "status": status,
        "detections": detections,
    }


def main() -> None:
    try:
        summary = analyze_image(IMAGE_PATH, OUTPUT_PATH, conf=DEFAULT_CONF)
    except (FileNotFoundError, ValueError) as exc:
        print(json.dumps({"error": str(exc)}), file=sys.stderr)
        sys.exit(1)

    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
