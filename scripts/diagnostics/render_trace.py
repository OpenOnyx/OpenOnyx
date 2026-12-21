"""Wayland submission counts; empty callback commits are not new frames."""
import re


def summarize_wayland_trace(trace):
    commits, buffers, pending_buffers = {}, {}, set()
    pattern = re.compile(r'\[(\d+):(\d+):(\d+\.\d+)\].*-> (wl_surface[#@]\d+)\.(attach|commit)\((.*)\)')
    for line in trace.splitlines():
        match = pattern.search(line)
        if not match:
            continue
        hours, minutes, seconds, surface, method, arguments = match.groups()
        timestamp = (int(hours) * 3600 + int(minutes) * 60 + float(seconds)) * 1000
        if method == 'attach':
            if arguments.startswith('wl_buffer'):
                pending_buffers.add(surface)
            else:
                pending_buffers.discard(surface)
        else:
            commits.setdefault(surface, []).append(timestamp)
            if surface in pending_buffers:
                buffers.setdefault(surface, []).append(timestamp)
                pending_buffers.discard(surface)

    def summarize(groups):
        return {surface: {
            'count': len(times),
            'approxHz': 1000 * (len(times) - 1) / (times[-1] - times[0])
                if len(times) > 1 and times[-1] > times[0] else None,
        } for surface, times in groups.items()}

    return dict(waylandSurfaceCommits=summarize(commits), waylandBufferCommits=summarize(buffers))
