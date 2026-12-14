-- Open Music Workbench filesystem bridge for REAPER.
local r = reaper
local null = {}
local array_mt = {}
local function array() return setmetatable({}, array_mt) end

local escapes = { ['"'] = '\\"', ['\\'] = '\\\\', ['\b'] = '\\b',
  ['\f'] = '\\f', ['\n'] = '\\n', ['\r'] = '\\r', ['\t'] = '\\t' }
local function quote(s)
  return '"' .. s:gsub('[%z\1-\31\\"]', function(c)
    return escapes[c] or string.format('\\u%04x', c:byte())
  end) .. '"'
end

local function encode(value)
  local kind = type(value)
  if value == null or kind == "nil" then return "null" end
  if kind == "string" then return quote(value) end
  if kind == "boolean" then return tostring(value) end
  if kind == "number" then
    assert(value == value and math.abs(value) < math.huge, "Invalid JSON number")
    return string.format("%.17g", value):gsub(",", ".")
  end
  assert(kind == "table", "Unsupported JSON value")
  local parts = {}
  if getmetatable(value) == array_mt then
    for _, entry in ipairs(value) do parts[#parts + 1] = encode(entry) end
    return "[" .. table.concat(parts, ",") .. "]"
  end
  for key, entry in pairs(value) do parts[#parts + 1] = quote(key) .. ":" .. encode(entry) end
  return "{" .. table.concat(parts, ",") .. "}"
end

local function decode(source)
  local pos = 1
  local function whitespace()
    local _, stop = source:find("^[ \t\r\n]*", pos)
    pos = stop + 1
  end
  local function hex()
    local digits = source:sub(pos, pos + 3)
    assert(#digits == 4 and digits:match("^%x+$"), "Invalid Unicode escape")
    pos = pos + 4
    return tonumber(digits, 16)
  end
  local function read_string()
    pos = pos + 1
    local chunks = {}
    while pos <= #source do
      local first, last = source:find('^[^%z\1-\31\\"]*', pos)
      if last >= first then chunks[#chunks + 1] = source:sub(first, last) end
      pos = last + 1
      local c = source:sub(pos, pos)
      pos = pos + 1
      if c == '"' then
        local result = table.concat(chunks)
        assert(utf8.len(result), "Invalid UTF-8")
        return result
      end
      assert(c == '\\', "Invalid JSON string")
      local escape = source:sub(pos, pos)
      pos = pos + 1
      if escape == "u" then
        local cp = hex()
        if cp >= 0xD800 and cp <= 0xDBFF then
          assert(source:sub(pos, pos + 1) == "\\u", "Missing low surrogate")
          pos = pos + 2
          local low = hex()
          assert(low >= 0xDC00 and low <= 0xDFFF, "Invalid low surrogate")
          cp = 0x10000 + (cp - 0xD800) * 1024 + low - 0xDC00
        end
        assert(cp < 0xD800 or cp > 0xDFFF, "Unpaired surrogate")
        chunks[#chunks + 1] = utf8.char(cp)
      else
        local chars = { ['"'] = '"', ['\\'] = '\\', ['/'] = '/', b = '\b', f = '\f', n = '\n', r = '\r', t = '\t' }
        chunks[#chunks + 1] = assert(chars[escape], "Invalid JSON escape")
      end
    end
    error("Unterminated JSON string")
  end
  local read_value
  read_value = function(depth)
    assert(depth < 128, "JSON nesting exceeds limit")
    whitespace()
    local c = source:sub(pos, pos)
    if c == '"' then return read_string() end
    if c == "{" or c == "[" then
      local object = c == "{"
      local close = object and "}" or "]"
      local result = object and {} or array()
      pos = pos + 1
      whitespace()
      if source:sub(pos, pos) == close then pos = pos + 1; return result end
      while true do
        whitespace()
        if object then
          assert(source:sub(pos, pos) == '"', "Expected JSON key")
          local key = read_string()
          whitespace()
          assert(source:sub(pos, pos) == ":", "Expected colon")
          pos = pos + 1
          result[key] = read_value(depth + 1)
        else
          result[#result + 1] = read_value(depth + 1)
        end
        whitespace()
        local delimiter = source:sub(pos, pos)
        pos = pos + 1
        if delimiter == close then return result end
        assert(delimiter == ",", "Expected JSON delimiter")
      end
    end
    for literal, value in pairs({["true"] = true, ["false"] = false, ["null"] = null}) do
      if source:sub(pos, pos + #literal - 1) == literal then
        pos = pos + #literal
        return value
      end
    end
    local number = source:match("^-?%d+", pos)
    assert(number and not number:match("^%-?0%d"), "Invalid JSON value")
    pos = pos + #number
    if source:sub(pos, pos) == "." then
      local fraction = assert(source:match("^%.%d+", pos), "Invalid fraction")
      number, pos = number .. fraction, pos + #fraction
    end
    if source:sub(pos, pos):match("[eE]") then
      local exponent = assert(source:match("^[eE][+-]?%d+", pos), "Invalid exponent")
      number, pos = number .. exponent, pos + #exponent
    end
    local value = tonumber(number)
    assert(value and math.abs(value) < math.huge, "Invalid JSON number")
    return value
  end
  local result = read_value(0)
  whitespace()
  assert(pos > #source, "Unexpected trailing JSON")
  return result
end

local windows = package.config:sub(1, 1) == "\\"
local function is_ascii(value)
  return type(value) == "string" and value ~= "" and not value:find("[\128-\255]")
end
local root = os.getenv("OMP_REAPER_BRIDGE_DIR")
if not root or root == "" then
  if windows then
    local localapp = os.getenv("LOCALAPPDATA") or (os.getenv("USERPROFILE") and (os.getenv("USERPROFILE") .. "/AppData/Local"))
    if is_ascii(localapp) then
      root = localapp .. "/OpenMusicWorkbench/reaper-bridge"
    else
      local pub = os.getenv("PUBLIC")
      if is_ascii(pub) then
        root = pub .. "/OpenMusicWorkbench/reaper-bridge"
      else
        root = assert(localapp, "Could not resolve bridge directory") .. "/OpenMusicWorkbench/reaper-bridge"
      end
    end
  else
    root = assert(os.getenv("HOME")) .. "/.local/share/open-music-workbench/reaper-bridge"
  end
end
local requests, responses = root .. "/requests", root .. "/responses"
r.RecursiveCreateDirectory(requests, 0)
r.RecursiveCreateDirectory(responses, 0)

local function atomic_write(filename, value)
  local bytes = encode(value)
  local temporary = filename .. ".tmp"
  local file = assert(io.open(temporary, "wb"))
  local written, reason = file:write(bytes)
  local closed, close_reason = file:close()
  assert(written, reason)
  assert(closed, close_reason)
  local ok, rename_reason = os.rename(temporary, filename)
  if not ok and windows then
    os.remove(filename)
    ok, rename_reason = os.rename(temporary, filename)
  end
  assert(ok, rename_reason)
end

local function tick(qn) return math.max(0, math.floor(qn * 960 + 0.5)) end
local function time_tick(time) return tick(r.TimeMap2_timeToQN(0, time)) end
local function measure_start(bar)
  local start = r.TimeMap_GetMeasureInfo(0, bar - 1)
  return start
end
local function bar_count()
  local bars, measure = r.TimeMap2_timeToBeats(0, r.GetProjectLength(0))
  return math.max(1, measure + (bars > 0.00001 and 1 or 0))
end
local function status()
  local num, den, bpm = r.TimeMap_GetTimeSigAtTime(0, 0)
  -- REAPER returns numerator, denominator, tempo.
  return { alive = true, timestampMs = os.time() * 1000, reaperVersion = r.GetAppVersion(),
    projectName = r.GetProjectName(0), bpm = bpm, timeSigNum = num, timeSigDen = den,
    playState = r.GetPlayState(), cursorSec = r.GetCursorPosition(), trackCount = r.CountTracks(0) }
end
local function track_string(track, field)
  local _, value = r.GetSetMediaTrackInfo_String(track, field, "", false)
  return value
end
local function info(track, field) return r.GetMediaTrackInfo_Value(track, field) end
local function fx_list(track)
  local result = array()
  for i = 0, r.TrackFX_GetCount(track) - 1 do
    local _, name = r.TrackFX_GetFXName(track, i, "")
    result[#result + 1] = { index = i, name = name, enabled = r.TrackFX_GetEnabled(track, i) }
  end
  return result
end
local function markers()
  local result = array()
  local _, marker_count, region_count = r.CountProjectMarkers(0)
  for i = 0, marker_count + region_count - 1 do
    local _, region, position, ending, name, id = r.EnumProjectMarkers3(0, i)
    local kind, label = name:match("^%[OMP:([%a]+)%] (.*)$")
    result[#result + 1] = { id = id, isRegion = region, name = label or name,
      kind = kind, startTick = time_tick(position), endTick = region and time_tick(ending) or nil }
  end
  return result
end
local function get_state()
  local result = status()
  result.totalBars, result.tracks, result.markers = bar_count(), array(), markers()
  for i = 0, result.trackCount - 1 do
    local track = r.GetTrack(0, i)
    local fx_names = array()
    for _, fx in ipairs(fx_list(track)) do fx_names[#fx_names + 1] = fx.name end
    result.tracks[#result.tracks + 1] = {
      index = i + 1, name = track_string(track, "P_NAME"),
      volDb = 20 * math.log(math.max(1e-8, info(track, "D_VOL")), 10),
      pan = info(track, "D_PAN"), mute = info(track, "B_MUTE") ~= 0,
      solo = info(track, "I_SOLO") ~= 0, fxNames = fx_names }
  end
  return result
end

local function int_str(value) return string.format("%d", math.floor(value + 0.5)) end
local function note_key(start_tick, midi, channel)
  return int_str(start_tick) .. ":" .. int_str(midi) .. ":" .. int_str(channel)
end

local function read_take(item, take, notes, ccs)
  local item_pos = r.GetMediaItemInfo_Value(item, "D_POSITION")
  local item_len = r.GetMediaItemInfo_Value(item, "D_LENGTH")
  local win_start = r.TimeMap2_timeToQN(0, item_pos)
  local win_end = r.TimeMap2_timeToQN(0, item_pos + math.max(0, item_len))
  local function ppq_qn(ppq) return r.MIDI_GetProjQNFromPPQPos(take, ppq) end
  local function ppq_tick(ppq) return tick(ppq_qn(ppq)) end
  local _, note_count, cc_count, text_count = r.MIDI_CountEvts(take)
  local exact_meta, all_meta, native_lyrics = {}, {}, {}
  for i = 0, text_count - 1 do
    local ok, _, _, ppq, kind, message = r.MIDI_GetTextSysexEvt(take, i)
    if ok then
      local qn = ppq_qn(ppq)
      if qn >= win_start - 0.5 and qn <= win_end + 0.5 then
        local t = tick(math.max(win_start, math.min(win_end, qn)))
        if kind == 1 and message:sub(1, 8) == "OMPnote:" then
          local valid, note = pcall(decode, message:sub(9))
          if valid and type(note) == "table" and type(note.midi) == "number" then
            local entry = { tick = t, midi = math.floor(note.midi + 0.5),
              channel = math.floor((note.channel or 1) + 0.5), note = note, used = false }
            local key = note_key(t, entry.midi, entry.channel)
            exact_meta[key] = exact_meta[key] or {}
            table.insert(exact_meta[key], entry)
            all_meta[#all_meta + 1] = entry
          end
        elseif kind == 5 and message ~= "" then
          native_lyrics[#native_lyrics + 1] = { tick = t, lyric = message, used = false }
        end
      end
    end
  end
  local function claim_exact(key)
    local bucket = exact_meta[key]
    if not bucket then return nil end
    for _, entry in ipairs(bucket) do
      if not entry.used then entry.used = true; return entry.note end
    end
    return nil
  end
  local function claim_nearby(start_tick, midi)
    local best, best_dist = nil, 481
    for _, entry in ipairs(all_meta) do
      if not entry.used and entry.midi == midi then
        local dist = math.abs(entry.tick - start_tick)
        if dist < best_dist then best, best_dist = entry, dist end
      end
    end
    if best then best.used = true; return best.note end
    local best_lyric, best_lyric_dist = nil, 241
    for _, entry in ipairs(native_lyrics) do
      if not entry.used then
        local dist = math.abs(entry.tick - start_tick)
        if dist < best_lyric_dist then best_lyric, best_lyric_dist = entry, dist end
      end
    end
    if best_lyric then best_lyric.used = true; return { lyric = best_lyric.lyric } end
    return {}
  end
  for i = 0, note_count - 1 do
    local ok, _, _, first, last, channel, midi, velocity = r.MIDI_GetNote(take, i)
    if ok then
      local start_qn, end_qn = ppq_qn(first), ppq_qn(last)
      if end_qn > win_start + 1e-6 and start_qn < win_end - 1e-6 then
        local start = tick(math.max(win_start, start_qn))
        local stop = tick(math.min(win_end, end_qn))
        local ch = math.floor(channel + 0.5) + 1
        local pitch = math.floor(midi + 0.5)
        local key = note_key(start, pitch, ch)
        local tag = claim_exact(key) or claim_nearby(start, pitch)
        notes[#notes + 1] = { id = tag.id, lyric = tag.lyric, phoneme = tag.phoneme,
          startTick = start, durationTicks = math.max(1, stop - start),
          midi = pitch, velocity = math.floor(velocity + 0.5), channel = ch }
      end
    end
  end
  for i = 0, cc_count - 1 do
    local ok, _, _, ppq, message, channel, number, value = r.MIDI_GetCC(take, i)
    if ok and message == 0xB0 then
      local qn = ppq_qn(ppq)
      if qn >= win_start - 1e-6 and qn <= win_end + 1e-6 then
        ccs[#ccs + 1] = { tick = tick(math.max(win_start, math.min(win_end, qn))),
          controller = math.floor(number + 0.5), value = math.floor(value + 0.5),
          channel = math.floor(channel + 0.5) + 1 }
      end
    end
  end
end

local function read_midi()
  local state = status()
  local project, filename = r.EnumProjects(-1)
  local _, title = r.GetProjExtState(0, "OMP", "title")
  local tracks, seen_ids = array(), {}
  for i = 0, state.trackCount - 1 do
    local track = r.GetTrack(0, i)
    local notes, ccs = array(), array()
    local has_midi, has_audio = false, false
    for j = 0, r.CountTrackMediaItems(track) - 1 do
      local item = r.GetTrackMediaItem(track, j)
      local take = r.GetActiveTake(item)
      if take and r.TakeIsMIDI(take) then
        has_midi = true
        read_take(item, take, notes, ccs)
      elseif take then
        has_audio = true
      end
    end
    table.sort(notes, function(a, b)
      if a.startTick ~= b.startTick then return a.startTick < b.startTick end
      if a.midi ~= b.midi then return a.midi < b.midi end
      return a.durationTicks < b.durationTicks
    end)
    table.sort(ccs, function(a, b) return a.tick < b.tick end)
    local raw_id = track_string(track, "P_EXT:OMP_ID")
    local role = track_string(track, "P_EXT:OMP_ROLE")
    local track_guid = r.GetTrackGUID(track)
    local effective_id = (raw_id ~= "" and not seen_ids[raw_id]) and raw_id or track_guid
    seen_ids[effective_id] = true
    tracks[#tracks + 1] = { id = effective_id,
      trackGuid = track_guid, audioOnly = has_audio and not has_midi,
      role = role ~= "" and role or nil, roleExplicit = role ~= "",
      name = track_string(track, "P_NAME"),
      gain = info(track, "D_VOL"), pan = info(track, "D_PAN"),
      muted = info(track, "B_MUTE") ~= 0, solo = info(track, "I_SOLO") ~= 0,
      midiChannel = tonumber(track_string(track, "P_EXT:OMP_CHANNEL")),
      notes = notes, ccEvents = ccs }
  end
  local base_id = filename and filename ~= "" and filename:match("([^/\\]+)$") or nil
  return { projectToken = tostring(project), id = base_id, title = title ~= "" and title or state.projectName,
    bpm = state.bpm, timeSignature = setmetatable({ state.timeSigNum, state.timeSigDen }, array_mt),
    ppq = 960, totalBars = bar_count(), endTick = time_tick(r.GetProjectLength(0)),
    markers = markers(), tracks = tracks }
end

local function find_track(selector)
  if type(selector) == "number" then return r.GetTrack(0, selector - 1) end
  for i = 0, r.CountTracks(0) - 1 do
    local track = r.GetTrack(0, i)
    if track_string(track, "P_NAME") == selector then return track end
  end
end
local function add_track(name)
  local index = r.CountTracks(0)
  r.InsertTrackAtIndex(index, true)
  local track = assert(r.GetTrack(0, index), "Could not create track")
  r.GetSetMediaTrackInfo_String(track, "P_NAME", name, true)
  return track
end
local function apply_mixer(track, p)
  if p.volumeDb ~= nil then r.SetMediaTrackInfo_Value(track, "D_VOL", 10 ^ (p.volumeDb / 20))
  elseif p.gain ~= nil then r.SetMediaTrackInfo_Value(track, "D_VOL", p.gain) end
  if p.pan ~= nil then r.SetMediaTrackInfo_Value(track, "D_PAN", p.pan) end
  local mute = p.mute
  if mute == nil then mute = p.muted end
  if mute ~= nil then r.SetMediaTrackInfo_Value(track, "B_MUTE", mute and 1 or 0) end
  if p.solo ~= nil then r.SetMediaTrackInfo_Value(track, "I_SOLO", p.solo and 2 or 0) end
end

local function set_mixer(p)
  local track = assert(find_track(p.track), "Track not found")
  apply_mixer(track, p)
  local send = p.createSend
  local index
  if send then
    local dest = find_track(send.track)
    if not dest and type(send.track) == "string" and send.createIfMissing then dest = add_track(send.track) end
    assert(dest and dest ~= track, "Invalid send destination")
    index = r.CreateTrackSend(track, dest)
    assert(index >= 0, "Could not create send")
    if send.sidechain then
      r.SetMediaTrackInfo_Value(dest, "I_NCHAN", math.max(4, info(dest, "I_NCHAN")))
      r.SetTrackSendInfo_Value(track, 0, index, "I_DSTCHAN", 2)
    end
    if send.gain then r.SetTrackSendInfo_Value(track, 0, index, "D_VOL", send.gain) end
  end
  return { sendIndex = index }
end

local function manage_fx(p)
  local track = assert(find_track(p.track), "Track not found")
  if p.action == "list" then return fx_list(track) end
  if p.action == "add" then
    local index = r.TrackFX_AddByName(track, p.name, false, -1)
    assert(index >= 0, "FX could not be loaded")
    return { index = index }
  end
  local index = p.fxIndex
  assert(index and index >= 0 and index < r.TrackFX_GetCount(track), "Invalid FX index")
  if p.action == "set_enabled" then
    r.TrackFX_SetEnabled(track, index, p.enabled)
    return { enabled = r.TrackFX_GetEnabled(track, index) }
  end
  local count = r.TrackFX_GetNumParams(track, index)
  if p.action == "get_params" then
    local params = array()
    for i = 0, count - 1 do
      local _, name = r.TrackFX_GetParamName(track, index, i, "")
      params[#params + 1] = { index = i, name = name, value = r.TrackFX_GetParamNormalized(track, index, i) }
    end
    return params
  end
  assert(p.action == "set_param" and p.paramIndex and p.paramIndex >= 0 and p.paramIndex < count, "Invalid FX parameter")
  assert(r.TrackFX_SetParamNormalized(track, index, p.paramIndex, p.value), "FX parameter write failed")
  return { value = r.TrackFX_GetParamNormalized(track, index, p.paramIndex) }
end

local function transport(p)
  if p.action == "play" then r.OnPlayButton()
  elseif p.action == "stop" then r.OnStopButton()
  elseif p.action == "pause" then r.OnPauseButton()
  elseif p.action == "goto_bar" then r.SetEditCurPos(measure_start(p.bar), true, false)
  elseif p.action == "loop_bars" then
    r.GetSet_LoopTimeRange(true, true, measure_start(p.startBar), measure_start(p.endBar + 1), false)
    r.GetSetRepeat(1)
  else error("Unknown transport action") end
  return { playState = r.GetPlayState(), cursorSec = r.GetCursorPosition() }
end

local function sync_tracks(p)
  if p.expectedProject then
    local project = r.EnumProjects(-1)
    assert(tostring(project) == p.expectedProject, "Active Reaper project changed before sync")
  end
  if p.bpm then r.SetCurrentBPM(0, p.bpm, false) end
  if p.timeSignature then
    local index = -1
    for i = 0, r.CountTempoTimeSigMarkers(0) - 1 do
      local _, position = r.GetTempoTimeSigMarker(0, i)
      if math.abs(position) < 0.000001 then index = i; break end
    end
    assert(r.SetTempoTimeSigMarker(0, index, 0, -1, -1, p.bpm or r.Master_GetTempo(),
      p.timeSignature[1], p.timeSignature[2], false), "Could not set tempo and meter")
  end
  if p.title then r.SetProjExtState(0, "OMP", "title", p.title) end
  for _, meter in ipairs(p.meters or {}) do
    if meter.startTick > 0 then
      local position = r.TimeMap2_QNToTime(0, meter.startTick / 960)
      local num, den, bpm = r.TimeMap_GetTimeSigAtTime(0, position)
      local next_num, next_den = meter.timeSignature[1], meter.timeSignature[2]
      if num ~= next_num or den ~= next_den then
        assert(r.SetTempoTimeSigMarker(0, -1, position, -1, -1, p.bpm or bpm, next_num, next_den, false),
          "Could not set section meter")
      end
    end
  end
  if p.markers then
    for i = r.CountProjectMarkers(0) - 1, 0, -1 do
      local _, region, _, _, name = r.EnumProjectMarkers3(0, i)
      if region and name:match("^%[OMP:[%a]+%] ") then r.DeleteProjectMarkerByIndex(0, i) end
    end
    local function seconds(t) return r.TimeMap2_QNToTime(0, t / 960) end
    for _, marker in ipairs(p.markers) do
      r.AddProjectMarker2(0, true, seconds(marker.startTick), seconds(marker.endTick),
        "[OMP:" .. (marker.kind or "Verse") .. "] " .. marker.name, -1, 0)
    end
  end
  local used, allowed, ids = {}, {}, array()
  for _, role in ipairs(p.onlyRoles or {}) do allowed[role] = true end
  local function match_track(layer)
    if p.appendTracks then return nil end
    local named, role_match
    for i = 0, r.CountTracks(0) - 1 do
      local track = r.GetTrack(0, i)
      if not used[track] then
        local guid = r.GetTrackGUID(track)
        if layer.trackGuid then
          if guid == layer.trackGuid then return track end
        elseif guid == layer.id or track_string(track, "P_EXT:OMP_ID") == layer.id then
          return track
        end
        local role = track_string(track, "P_EXT:OMP_ROLE")
        if track_string(track, "P_NAME") == layer.name and (role == "" or role == layer.role) then named = named or track end
        if role == layer.role then role_match = role_match or track end
      end
    end
    if not p.exactTracks then return named or role_match end
  end
  local function insert_note_with_meta(take, n, default_channel)
    local ch = n.channel or default_channel
    local first = r.MIDI_GetPPQPosFromProjQN(take, n.startTick / 960)
    local last = r.MIDI_GetPPQPosFromProjQN(take, (n.startTick + n.durationTicks) / 960)
    assert(r.MIDI_InsertNote(take, false, false, first, last,
      ch - 1, n.midi, n.velocity, true), "MIDI note insert failed")
    if n.id or n.lyric or n.phoneme then
      r.MIDI_InsertTextSysexEvt(take, false, false, first, 1, "OMPnote:" ..
        encode({ id = n.id, lyric = n.lyric, phoneme = n.phoneme, midi = n.midi, channel = ch }))
    end
    if n.lyric and n.lyric ~= "" then
      r.MIDI_InsertTextSysexEvt(take, false, false, first, 5, n.lyric)
    end
  end
  for _, layer in ipairs(p.tracks) do
    if not p.onlyRoles or allowed[layer.role] then
      local track = match_track(layer)
      assert(track or not layer.trackGuid, "Target track disappeared before sync")
      track = track or add_track(layer.name)
      used[track] = true
      local channel = layer.midiChannel or 1
      r.GetSetMediaTrackInfo_String(track, "P_NAME", layer.name, true)
      r.GetSetMediaTrackInfo_String(track, "P_EXT:OMP_ID", layer.id, true)
      r.GetSetMediaTrackInfo_String(track, "P_EXT:OMP_ROLE", layer.role, true)
      r.GetSetMediaTrackInfo_String(track, "P_EXT:OMP_CHANNEL", tostring(channel), true)
      local range = layer.replaceRange
      local patched_in_place = false
      if range and type(range.startTick) == "number" and type(range.endTick) == "number" then
        local range_start_sec = r.TimeMap2_QNToTime(0, range.startTick / 960)
        local range_end_sec = r.TimeMap2_QNToTime(0, range.endTick / 960)
        local overlapping = {}
        for j = 0, r.CountTrackMediaItems(track) - 1 do
          local item = r.GetTrackMediaItem(track, j)
          local take = r.GetActiveTake(item)
          if take and r.TakeIsMIDI(take) then
            local pos = r.GetMediaItemInfo_Value(item, "D_POSITION")
            local stop = pos + r.GetMediaItemInfo_Value(item, "D_LENGTH")
            if stop > range_start_sec + 1e-6 and pos < range_end_sec - 1e-6 then
              overlapping[#overlapping + 1] = take
            end
          end
        end
        if #overlapping > 0 then
          for _, take in ipairs(overlapping) do
            local _, nc, _, tc = r.MIDI_CountEvts(take)
            for idx = nc - 1, 0, -1 do
              local ok, _, _, first = r.MIDI_GetNote(take, idx)
              if ok then
                local t = tick(r.MIDI_GetProjQNFromPPQPos(take, first))
                if t >= range.startTick and t < range.endTick then r.MIDI_DeleteNote(take, idx) end
              end
            end
            for idx = tc - 1, 0, -1 do
              local ok, _, _, ppq, kind, msg = r.MIDI_GetTextSysexEvt(take, idx)
              if ok and ((kind == 1 and msg:sub(1, 8) == "OMPnote:") or kind == 5) then
                local t = tick(r.MIDI_GetProjQNFromPPQPos(take, ppq))
                if t >= range.startTick and t < range.endTick then r.MIDI_DeleteTextSysexEvt(take, idx) end
              end
            end
          end
          local target_take = overlapping[1]
          for _, n in ipairs(layer.notes) do
            if n.startTick >= range.startTick and n.startTick < range.endTick then
              insert_note_with_meta(target_take, n, channel)
            end
          end
          for _, take in ipairs(overlapping) do r.MIDI_Sort(take) end
          patched_in_place = true
        end
      end
      if not patched_in_place then
        local ending = p.endTick or 0
        for _, note in ipairs(layer.notes) do ending = math.max(ending, note.startTick + note.durationTicks) end
        for _, cc in ipairs(layer.ccEvents or {}) do ending = math.max(ending, cc.tick + 1) end
        local previous_items = {}
        if p.replaceMidi ~= false then
          for j = r.CountTrackMediaItems(track) - 1, 0, -1 do
            local item = r.GetTrackMediaItem(track, j)
            local take = r.GetActiveTake(item)
            if take and r.TakeIsMIDI(take) then previous_items[#previous_items + 1] = item end
          end
        end
        if #layer.notes > 0 or #(layer.ccEvents or {}) > 0 then
          local item = assert(r.CreateNewMIDIItemInProj(track, 0, math.max(ending, 1) / 960, true), "MIDI item creation failed")
          local built, build_err = pcall(function()
            local take = assert(r.GetActiveTake(item), "MIDI take creation failed")
            for _, n in ipairs(layer.notes) do insert_note_with_meta(take, n, channel) end
            for _, cc in ipairs(layer.ccEvents or {}) do
              local ppq = r.MIDI_GetPPQPosFromProjQN(take, cc.tick / 960)
              assert(r.MIDI_InsertCC(take, false, false, ppq, 0xB0,
                (cc.channel or channel) - 1, cc.controller, cc.value), "MIDI CC insert failed")
            end
            r.MIDI_Sort(take)
          end)
          if not built then
            r.DeleteTrackMediaItem(track, item)
            error(build_err, 0)
          end
        end
        for _, previous in ipairs(previous_items) do r.DeleteTrackMediaItem(track, previous) end
      end
      if p.preserveExistingFx == false then
        for i = r.TrackFX_GetCount(track) - 1, 0, -1 do r.TrackFX_Delete(track, i) end
      end
      if not patched_in_place then apply_mixer(track, layer) end
      ids[#ids + 1] = layer.id
    end
  end
  return { trackIds = ids }
end

local commands = { get_state = get_state, read_midi = read_midi, sync_tracks = sync_tracks,
  set_mixer = set_mixer, manage_fx = manage_fx, transport = transport }

local function respond(name)
  local id = name:match("^([A-Za-z0-9_-]+)%.json$")
  if not id or #id < 4 or #id > 64 then return end
  local filename = requests .. "/" .. name
  local file = io.open(filename, "rb")
  if not file then return end
  local bytes = file:read("*a")
  file:close()
  local ok, result = pcall(function()
    local request = decode(bytes)
    assert(request.id == id, "Invalid request ID")
    if type(request.expiresAtMs) == "number" and request.expiresAtMs < os.time() * 1000 then
      error("Bridge request expired", 0)
    end
    local command = request.command
    local handler = assert(commands[command], "Unknown bridge command")
    local params = request.params or {}
    local read_only = command == "get_state" or command == "read_midi" or
      (command == "manage_fx" and (params.action == "list" or params.action == "get_params"))
    if read_only then return handler(params) end
    r.Undo_BeginBlock()
    local success, value = pcall(handler, params)
    r.Undo_EndBlock("OMP Agent: " .. command, -1)
    r.UpdateArrange()
    if not success then error(value, 0) end
    return value
  end)
  os.remove(filename)
  local wrote, write_err = pcall(atomic_write, responses .. "/" .. id .. ".json",
    ok and { ok = true, data = result } or { ok = false, error = tostring(result) })
  if not wrote then
    pcall(atomic_write, responses .. "/" .. id .. ".json", { ok = false, error = tostring(write_err) })
  end
end

local last_poll, last_status = -math.huge, -math.huge
local function tick_loop()
  local now = r.time_precise()
  if now - last_status >= 0.5 then
    last_status = now
    pcall(function() atomic_write(root .. "/status.json", status()) end)
  end
  if now - last_poll >= 1 / 30 then
    last_poll = now
    r.EnumerateFiles(requests, -1)
    local pending = {}
    local i = 0
    while true do
      local name = r.EnumerateFiles(requests, i)
      if not name then break end
      if name:match("%.json$") then pending[#pending + 1] = name end
      i = i + 1
    end
    for _, name in ipairs(pending) do pcall(respond, name) end
  end
end
local function loop()
  pcall(tick_loop)
  r.defer(loop)
end
loop()
