"""Summarize an example project's tasks in a Markdown report."""

import argparse
from collections import Counter
from dataclasses import dataclass
from datetime import date, timedelta
from pathlib import Path


@dataclass(frozen=True)
class Task:
    title: str
    area: str
    owner: str
    status: str
    estimate: int
    due: date | None = None


AREAS = ("Editor", "Workspace", "Documentation")
STATUS_LABELS = {
    "open": "Open",
    "active": "In progress",
    "done": "Done",
}


def sample_tasks(today: date) -> list[Task]:
    """Return sample work with dates relative to the report date."""
    yesterday = today - timedelta(days=1)
    tomorrow = today + timedelta(days=1)
    next_week = today + timedelta(days=7)

    return [
        Task("Review keyboard shortcuts", "Editor", "Alex", "done", 2),
        Task("Improve tab navigation", "Editor", "Alex", "active", 4, tomorrow),
        Task("Check syntax colors", "Editor", "Sam", "open", 3, next_week),
        Task("Add sample project files", "Workspace", "Jo", "done", 3),
        Task("Review folder sorting", "Workspace", "Jo", "open", 2, yesterday),
        Task("Test workspace recovery", "Workspace", "Sam", "active", 5, tomorrow),
        Task("Update the quick start", "Documentation", "Sam", "done", 2),
        Task("Document keyboard navigation", "Documentation", "Alex", "open", 3),
        Task("Capture example screenshots", "Documentation", "Jo", "open", 1, next_week),
    ]


def markdown_cell(value: str) -> str:
    """Escape characters that would break a Markdown table cell."""
    return value.replace("\\", "\\\\").replace("|", "\\|").replace("\n", " ")


def render_overview(tasks: list[Task], today: date) -> list[str]:
    counts = Counter(task.status for task in tasks)
    done = counts["done"]
    progress = done / len(tasks) if tasks else 0
    remaining_hours = sum(task.estimate for task in tasks if task.status != "done")

    return [
        "# Project report",
        "",
        f"Report date: {today:%Y-%m-%d}",
        "",
        "## Overview",
        "",
        f"- Completed: {done} of {len(tasks)} tasks ({progress:.0%})",
        f"- In progress: {counts['active']}",
        f"- Open: {counts['open']}",
        f"- Remaining estimate: {remaining_hours} h",
    ]


def render_schedule(tasks: list[Task], today: date) -> list[str]:
    lines = ["## Upcoming work", ""]
    scheduled = sorted(
        (task for task in tasks if task.status != "done" and task.due is not None),
        key=lambda task: (task.due or date.max, task.title),
    )

    if not scheduled:
        lines.append("No outstanding deadlines.")
        return lines

    for task in scheduled:
        if task.due is None:
            continue
        days = (task.due - today).days
        if days < 0:
            timing = "overdue"
        elif days == 0:
            timing = "due today"
        else:
            timing = f"due in {days} day(s)"
        lines.append(f"- {task.due:%Y-%m-%d} · {task.title} ({task.owner}, {timing})")

    return lines


def render_area(area: str, tasks: list[Task]) -> list[str]:
    lines = [f"### {area}", ""]
    if not tasks:
        lines.append("No tasks in this area.")
        return lines

    lines.extend([
        "| Task | Owner | Status | Estimate |",
        "| --- | --- | --- | ---: |",
    ])

    for task in sorted(tasks, key=lambda item: (item.status == "done", item.title)):
        cells = [
            markdown_cell(task.title),
            markdown_cell(task.owner),
            STATUS_LABELS[task.status],
            f"{task.estimate} h",
        ]
        lines.append("| " + " | ".join(cells) + " |")

    return lines


def render_workload(tasks: list[Task]) -> list[str]:
    lines = ["## Remaining work by owner", ""]
    estimates: Counter[str] = Counter()
    task_counts: Counter[str] = Counter()

    for task in tasks:
        if task.status == "done":
            continue
        estimates[task.owner] += task.estimate
        task_counts[task.owner] += 1

    if not estimates:
        lines.append("All tasks are complete.")
        return lines

    for owner, hours in sorted(estimates.items(), key=lambda item: (-item[1], item[0])):
        lines.append(f"- {owner}: {task_counts[owner]} task(s), {hours} h estimated")

    return lines


def build_report(tasks: list[Task], today: date) -> str:
    sections = [
        render_overview(tasks, today),
        render_schedule(tasks, today),
        ["## Tasks by area"],
    ]
    for area in AREAS:
        sections.append(render_area(area, [task for task in tasks if task.area == area]))

    sections.append(render_workload(tasks))
    return "\n\n".join("\n".join(section) for section in sections) + "\n"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--date",
        type=date.fromisoformat,
        default=date.today(),
        help="Report date in YYYY-MM-DD format (defaults to today).",
    )
    parser.add_argument(
        "--output",
        type=Path,
        help="Save the Markdown report to this path instead of printing it.",
    )
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    report = build_report(sample_tasks(args.date), args.date)
    if args.output is None:
        print(report, end="")
    else:
        args.output.write_text(report, encoding="utf-8")


if __name__ == "__main__":
    main()
