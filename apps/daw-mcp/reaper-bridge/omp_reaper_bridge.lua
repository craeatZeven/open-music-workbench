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
  local section_ids = {}
  local _, raw_ids = r.GetProjExtState(0, "OMP", "section_ids")
  if raw_ids and raw_ids ~= "" then
    local ok_ids, parsed_ids = pcall(decode, raw_ids)
    if ok_ids and type(parsed_ids) == "table" then section_ids = parsed_ids end
  end
  local _, marker_count, region_count = r.CountProjectMarkers(0)
  for i = 0, marker_count + region_count - 1 do
    local _, region, position, ending, name, id = r.EnumProjectMarkers3(0, i)
    local kind, label = name:match("^%[OMP:([%a]+)%] (.*)$")
    local key = tostring(id)
    result[#result + 1] = { id = id, sectionId = section_ids[key], isRegion = region, name = label or name,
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
    if role == "fx-bus" and not has_midi then
      -- Skip utility FX return buses (e.g. OMP Reverb) so they are never treated as MIDI composition layers.
    else
      local valid_role = role == "drums" or role == "bass" or role == "harmony" or role == "melody"
      local track_guid = r.GetTrackGUID(track)
      local effective_id = (raw_id ~= "" and not seen_ids[raw_id]) and raw_id or track_guid
      seen_ids[effective_id] = true
      tracks[#tracks + 1] = { id = effective_id,
        trackGuid = track_guid, audioOnly = has_audio and not has_midi,
        role = valid_role and role or nil, roleExplicit = valid_role,
        name = track_string(track, "P_NAME"),
        gain = info(track, "D_VOL"), pan = info(track, "D_PAN"),
        muted = info(track, "B_MUTE") ~= 0, solo = info(track, "I_SOLO") ~= 0,
        midiChannel = tonumber(track_string(track, "P_EXT:OMP_CHANNEL")),
        notes = notes, ccEvents = ccs }
    end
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

-- Sfizz 1.2.x VST3 state chunk helpers (base64 <-> bytes, REAPER vst_chunk protocol).
local base64_alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
local base64_lookup = {}
for i = 1, #base64_alphabet do base64_lookup[base64_alphabet:sub(i, i)] = i - 1 end

local function base64_encode(data)
  local out = {}
  local n = #data
  local i = 1
  while i <= n do
    local b1 = data:byte(i)
    local b2 = i + 1 <= n and data:byte(i + 1) or nil
    local b3 = i + 2 <= n and data:byte(i + 2) or nil
    local c1 = math.floor(b1 / 4)
    local c2 = (b1 % 4) * 16 + (b2 and math.floor(b2 / 16) or 0)
    out[#out + 1] = base64_alphabet:sub(c1 + 1, c1 + 1)
    out[#out + 1] = base64_alphabet:sub(c2 + 1, c2 + 1)
    if b2 then
      local c3 = (b2 % 16) * 4 + (b3 and math.floor(b3 / 64) or 0)
      out[#out + 1] = base64_alphabet:sub(c3 + 1, c3 + 1)
    else
      out[#out + 1] = "="
    end
    if b3 then
      out[#out + 1] = base64_alphabet:sub((b3 % 64) + 1, (b3 % 64) + 1)
    else
      out[#out + 1] = "="
    end
    i = i + 3
  end
  return table.concat(out)
end

local function base64_decode(text)
  assert(type(text) == "string", "Invalid SFIZZ chunk base64")
  local clean = text:gsub("%s+", "")
  assert(#clean > 0 and #clean % 4 == 0, "Invalid SFIZZ chunk base64 length")
  local out = {}
  for i = 1, #clean, 4 do
    local c1, c2, c3, c4 = clean:sub(i, i), clean:sub(i + 1, i + 1), clean:sub(i + 2, i + 2), clean:sub(i + 3, i + 3)
    local v1, v2 = base64_lookup[c1], base64_lookup[c2]
    assert(v1 and v2, "Invalid SFIZZ chunk base64 character")
    local last = i + 4 > #clean
    local pad2, pad3 = c3 == "=", c4 == "="
    if pad2 then
      assert(last and pad3, "Invalid SFIZZ chunk base64 padding")
    elseif pad3 then
      assert(last, "Invalid SFIZZ chunk base64 padding")
    end
    local v3 = pad2 and 0 or assert(base64_lookup[c3], "Invalid SFIZZ chunk base64 character")
    local v4 = (pad2 or pad3) and 0 or assert(base64_lookup[c4], "Invalid SFIZZ chunk base64 character")
    out[#out + 1] = string.char(math.floor(v1 * 4) + math.floor(v2 / 16))
    if not pad2 then out[#out + 1] = string.char((v2 % 16) * 16 + math.floor(v3 / 4)) end
    if not pad2 and not pad3 then out[#out + 1] = string.char((v3 % 4) * 64 + v4) end
  end
  return table.concat(out)
end

local SFIZZ_MAX_SFZ_PATH_BYTES = 4096

local function validate_sfz_path(sfz_path)
  assert(type(sfz_path) == "string" and sfz_path ~= "", "SFZ path must be a non-empty string")
  assert(not sfz_path:find("[%z\1-\31\127]"), "SFZ path contains invalid control characters")
  local normalized = sfz_path:gsub("\\", "/")
  assert(normalized:match("^/") or normalized:match("^[A-Za-z]:/"), "SFZ path must be absolute")
  for segment in normalized:gmatch("[^/]+") do
    assert(segment ~= "..", "SFZ path traversal is not allowed")
  end
  assert(normalized:lower():sub(-4) == ".sfz", "SFZ path must end with .sfz")
  assert(#normalized <= SFIZZ_MAX_SFZ_PATH_BYTES, "SFZ path exceeds 4096 byte limit")
  assert(utf8.len(normalized), "SFZ path must be valid UTF-8")
  if type(r.file_exists) == "function" then
    assert(r.file_exists(normalized), "SFZ file is not readable: " .. normalized)
  else
    local file = io.open(normalized, "rb")
    assert(file, "SFZ file is not readable: " .. normalized)
    local _, read_err = file:read(1)
    file:close()
    assert(not read_err, "SFZ file is not readable: " .. normalized)
  end
  return normalized
end

local function parse_sfizz_chunk(chunk_base64)
  local bytes = base64_decode(chunk_base64)
  local total = #bytes
  assert(total >= 8, "Invalid SFIZZ chunk: shorter than 8-byte header")
  local comp_size, flags = string.unpack("<I4I4", bytes, 1)
  assert(comp_size >= 12, "Invalid SFIZZ chunk: component state too short")
  assert(8 + comp_size <= total, "Invalid SFIZZ chunk: component state exceeds chunk bounds")
  local state_offset = 8
  local version = string.unpack("<I8", bytes, state_offset + 1)
  assert(version <= 5, "Unsupported SFIZZ state version: " .. tostring(version))
  local str_len = string.unpack("<i4", bytes, state_offset + 9)
  assert(str_len >= 1 and 12 + str_len <= comp_size, "Invalid SFIZZ chunk: sfz path length out of bounds")
  local path_start = state_offset + 12 + 1
  local terminator = path_start + str_len - 1
  assert(bytes:byte(terminator) == 0, "Invalid SFIZZ chunk: sfz path is not NUL-terminated")
  local sfz_path = bytes:sub(path_start, terminator - 1)
  assert(utf8.len(sfz_path) ~= nil, "Invalid SFIZZ chunk: sfz path is not valid UTF-8")
  return bytes, comp_size, flags, str_len, sfz_path
end

local function extract_sfizz_sfz_path(chunk_base64)
  local _, _, _, _, sfz_path = parse_sfizz_chunk(chunk_base64)
  return sfz_path
end

local function patch_sfizz_vst3_chunk(chunk_base64, normalized_sfz_path)
  local bytes, comp_size, flags, str_len = parse_sfizz_chunk(chunk_base64)
  local new_path_bytes = normalized_sfz_path .. "\0"
  local state_end = 8 + comp_size
  local path_start = 8 + 12 + 1
  local tail_state = bytes:sub(path_start + str_len, state_end)
  local trailer = bytes:sub(state_end + 1)
  local version_bytes = bytes:sub(9, 16)
  local new_state = version_bytes .. string.pack("<i4", #new_path_bytes) .. new_path_bytes .. tail_state
  local patched = string.pack("<I4I4", #new_state, flags) .. new_state .. trailer
  return base64_encode(patched)
end

local function load_sfizz_sfz(track, fx_index, sfz_path, preserve_existing)
  local normalized = validate_sfz_path(sfz_path)
  local ok_name, fx_name = r.TrackFX_GetFXName(track, fx_index, "")
  assert(ok_name ~= false and fx_name and fx_name:lower():find("sfizz", 1, true), "FX slot is not Sfizz")
  local ok_chunk, chunk = r.TrackFX_GetNamedConfigParm(track, fx_index, "vst_chunk")
  assert(ok_chunk and type(chunk) == "string" and chunk ~= "", "Could not read Sfizz vst_chunk")
  if preserve_existing then
    local existing = extract_sfizz_sfz_path(chunk)
    if existing ~= "" then return { sfzPath = existing, status = "preserved" } end
  end
  local patched = patch_sfizz_vst3_chunk(chunk, normalized)
  local set_ok, set_err = r.TrackFX_SetNamedConfigParm(track, fx_index, "vst_chunk", patched)
  assert(set_ok, "Could not write Sfizz vst_chunk: " .. tostring(set_err))
  local verify_ok, verified_chunk = r.TrackFX_GetNamedConfigParm(track, fx_index, "vst_chunk")
  assert(verify_ok and type(verified_chunk) == "string" and verified_chunk ~= "", "Could not read back Sfizz vst_chunk")
  local verified_path = extract_sfizz_sfz_path(verified_chunk)
  local matches = (windows and verified_path:lower() == normalized:lower()) or verified_path == normalized
  assert(matches, "Sfizz vst_chunk readback mismatch")
  return { sfzPath = verified_path, status = "loaded" }
end

local function manage_fx(p)
  local track = assert(find_track(p.track), "Track not found")
  if p.action == "list" then return fx_list(track) end
  if p.action == "add" then
    local index = r.TrackFX_AddByName(track, p.name, false, -1)
    assert(index >= 0, "FX could not be loaded")
    return { index = index }
  end
  if p.action == "load_sfz" then
    local target_index = p.fxIndex
    if target_index == nil then
      for _, fx in ipairs(fx_list(track)) do
        if fx.name:lower():find("sfizz", 1, true) then target_index = fx.index; break end
      end
    end
    assert(type(target_index) == "number" and target_index >= 0 and target_index < r.TrackFX_GetCount(track),
      "Sfizz FX slot not found")
    local loaded = load_sfizz_sfz(track, target_index, p.sfzPath, false)
    return { fxIndex = target_index, sfzPath = loaded.sfzPath, status = loaded.status }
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
    local section_ids = {}
    for _, marker in ipairs(p.markers) do
      local created_id = r.AddProjectMarker2(0, true, seconds(marker.startTick), seconds(marker.endTick),
        "[OMP:" .. (marker.kind or "Verse") .. "] " .. marker.name, -1, 0)
      if marker.sectionId and created_id and created_id >= 0 then
        section_ids[tostring(created_id)] = marker.sectionId
      end
    end
    r.SetProjExtState(0, "OMP", "section_ids", encode(section_ids))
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
      local ranges = layer.replaceRanges or (layer.replaceRange and { layer.replaceRange })
      local patched_in_place = ranges ~= nil
      for _, range in ipairs(ranges or {}) do
        assert(type(range.startTick) == "number" and type(range.endTick) == "number" and
          range.endTick > range.startTick, "Invalid MIDI replacement range")
        local range_start_sec = r.TimeMap2_QNToTime(0, range.startTick / 960)
        local range_end_sec = r.TimeMap2_QNToTime(0, range.endTick / 960)
        local overlapping = {}
        for j = 0, r.CountTrackMediaItems(track) - 1 do
          local item = r.GetTrackMediaItem(track, j)
          if r.GetMediaItemInfo_Value(item, "B_MUTE") == 0 then
            local take = r.GetActiveTake(item)
            if take and r.TakeIsMIDI(take) then
              local pos = r.GetMediaItemInfo_Value(item, "D_POSITION")
              local stop = pos + r.GetMediaItemInfo_Value(item, "D_LENGTH")
              if stop > range_start_sec + 1e-6 and pos < range_end_sec - 1e-6 then
                overlapping[#overlapping + 1] = take
              end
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
            local lyrics, metadata = {}, {}
            for idx = tc - 1, 0, -1 do
              local ok, _, _, ppq, kind, msg = r.MIDI_GetTextSysexEvt(take, idx)
              if ok and kind == 1 and msg:sub(1, 8) == "OMPnote:" then
                local t = tick(r.MIDI_GetProjQNFromPPQPos(take, ppq))
                if t >= range.startTick and t < range.endTick then
                  metadata[idx] = true
                  local parsed, entry = pcall(decode, msg:sub(9))
                  if parsed and type(entry) == "table" and type(entry.lyric) == "string" then
                    local key = tostring(ppq) .. ":" .. entry.lyric
                    lyrics[key] = (lyrics[key] or 0) + 1
                  end
                end
              end
            end
            for idx = tc - 1, 0, -1 do
              local ok, _, _, ppq, kind, msg = r.MIDI_GetTextSysexEvt(take, idx)
              if metadata[idx] then
                r.MIDI_DeleteTextSysexEvt(take, idx)
              elseif ok and kind == 5 then
                local key = tostring(ppq) .. ":" .. msg
                if (lyrics[key] or 0) > 0 then
                  r.MIDI_DeleteTextSysexEvt(take, idx)
                  lyrics[key] = lyrics[key] - 1
                end
              end
            end
          end
        end
        local new_take
        for _, n in ipairs(layer.notes) do
          if n.startTick >= range.startTick and n.startTick < range.endTick then
            local first = r.TimeMap2_QNToTime(0, n.startTick / 960)
            local last = r.TimeMap2_QNToTime(0, (n.startTick + n.durationTicks) / 960)
            local target_take
            for _, take in ipairs(overlapping) do
              local item = r.GetMediaItemTake_Item(take)
              local pos = r.GetMediaItemInfo_Value(item, "D_POSITION")
              if first >= pos - 1e-6 and last <= pos + r.GetMediaItemInfo_Value(item, "D_LENGTH") + 1e-6 then
                target_take = take
                break
              end
            end
            if not target_take then
              if not new_take then
                local item = assert(r.CreateNewMIDIItemInProj(track, range.startTick / 960,
                  range.endTick / 960, true), "MIDI patch item creation failed")
                new_take = assert(r.GetActiveTake(item), "MIDI patch take creation failed")
              end
              local item = r.GetMediaItemTake_Item(new_take)
              local position = r.GetMediaItemInfo_Value(item, "D_POSITION")
              local length = r.GetMediaItemInfo_Value(item, "D_LENGTH")
              if last > position + length then r.SetMediaItemInfo_Value(item, "D_LENGTH", last - position) end
              target_take = new_take
            end
            insert_note_with_meta(target_take, n, channel)
          end
        end
        for _, take in ipairs(overlapping) do r.MIDI_Sort(take) end
        if new_take then r.MIDI_Sort(new_take) end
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

local function scan_fx(p)
  local plugins, matches, total = array(), {}, 0
  local limit = math.max(0, math.min(5000, p.limit or 200))
  for _, query in ipairs(p.queries or {}) do matches[query] = array() end
  for i = 0, 4999 do
    local ok, name = r.EnumInstalledFX(i)
    if not ok then break end
    total = total + 1
    local found = false
    for query, names in pairs(matches) do
      if name:lower():find(query:lower(), 1, true) then
        names[#names + 1] = name
        found = true
      end
    end
    if found or (not p.queries and #plugins < limit) then plugins[#plugins + 1] = name end
  end
  return { totalScanned = total, plugins = plugins, matchesByQuery = matches,
    projectToken = tostring(r.EnumProjects(-1)) }
end

local function check_project(p)
  local project = r.EnumProjects(-1)
  assert(not p.expectedProject or tostring(project) == p.expectedProject, "Active REAPER project changed")
  return project
end

local function load_fx(track, candidates, reuse, is_instrument)
  if reuse then
    for _, fx in ipairs(fx_list(track)) do
      for _, candidate in ipairs(candidates) do
        local token = candidate:match("^.-:%s*(.+)$") or candidate
        if fx.name:lower():find(token:lower(), 1, true) then return fx.name, fx.index end
      end
    end
  end
  -- Insert instruments at slot 0 (-1000) so they precede existing EQ/compressor chains.
  local instantiate = is_instrument and -1000 or -1
  for _, name in ipairs(candidates) do
    local index = r.TrackFX_AddByName(track, name, false, instantiate)
    if index >= 0 then return name, index end
  end
end

local function audio_only(track)
  local audio = false
  for i = 0, r.CountTrackMediaItems(track) - 1 do
    local take = r.GetActiveTake(r.GetTrackMediaItem(track, i))
    if take and r.TakeIsMIDI(take) then return false end
    if take then audio = true end
  end
  return audio
end

local function apply_fx_chain(p)
  check_project(p)
  local applied, skipped, skipped_seen = array(), array(), {}
  local bus, bus_fx
  local function ensure_bus()
    if not bus then
      for i = 0, r.CountTracks(0) - 1 do
        local track = r.GetTrack(0, i)
        if track_string(track, "P_EXT:OMP_ROLE") == "fx-bus" and
          track_string(track, "P_NAME") == p.reverbBus.trackName then bus = track; break end
      end
      bus = bus or add_track(p.reverbBus.trackName)
      r.GetSetMediaTrackInfo_String(bus, "P_EXT:OMP_ROLE", "fx-bus", true)
      apply_mixer(bus, p.reverbBus)
      bus_fx = load_fx(bus, p.reverbBus.candidates, p.skipExisting ~= false)
    end
    return bus
  end
  for _, spec in ipairs(p.tracks) do
    for i = 0, r.CountTracks(0) - 1 do
      local track = r.GetTrack(0, i)
      local guid = r.GetTrackGUID(track)
      local role = track_string(track, "P_EXT:OMP_ROLE")
      local name = track_string(track, "P_NAME")
      if not spec.trackGuid and spec.role and role == "" and not skipped_seen[guid] then
        skipped_seen[guid] = true
        skipped[#skipped + 1] = name
      end
      if not audio_only(track) and ((spec.trackGuid and guid == spec.trackGuid) or
          (not spec.trackGuid and spec.role and role == spec.role and role ~= "" and role ~= "fx-bus")) then
        local instrument_index = p.skipExisting ~= false and r.TrackFX_GetInstrument(track) or -1
        local inst, inst_index
        if instrument_index >= 0 then
          local _, name = r.TrackFX_GetFXName(track, instrument_index, "")
          inst = name
          inst_index = instrument_index
        else
          inst, inst_index = load_fx(track, spec.instrumentCandidates or {}, false, true)
        end
        local fx = array()
        for _, slot in ipairs(spec.fxSlots or {}) do
          local loaded = load_fx(track, slot.candidates, p.skipExisting ~= false, false)
          if loaded then fx[#fx + 1] = loaded end
        end
        local sfz_path, sfz_status
        if inst and inst:lower():find("sfizz", 1, true) and type(spec.sfzPath) == "string" and spec.sfzPath ~= "" then
          local preserve = p.skipExisting ~= false and not spec.forceReloadSfz
          local ok_sfz, sfz_result = pcall(load_sfizz_sfz, track, inst_index, spec.sfzPath, preserve)
          if ok_sfz then
            sfz_path = sfz_result.sfzPath
            sfz_status = sfz_result.status
          else
            sfz_status = "error: " .. tostring(sfz_result)
          end
        end
        if spec.mixer then
          apply_mixer(track, spec.mixer)
          local gain = spec.mixer.reverbSendGain
          if p.reverbBus and gain and gain > 0 then
            local target = ensure_bus()
            if target ~= track then
              local bus_guid = r.GetTrackGUID(target)
              local send
              for j = 0, r.GetTrackNumSends(track, 0) - 1 do
                local _, send_tag = r.GetSetTrackSendInfo_String(track, 0, j, "P_EXT:OMP_REVERB_SEND", "", false)
                if send_tag == bus_guid then send = j; break end
              end
              if not send then
                send = r.CreateTrackSend(track, target)
                assert(send >= 0, "Could not create reverb send")
                r.GetSetTrackSendInfo_String(track, 0, send, "P_EXT:OMP_REVERB_SEND", bus_guid, true)
              end
              r.SetTrackSendInfo_Value(track, 0, send, "D_VOL", gain)
            end
          end
        end
        applied[#applied + 1] = { trackGuid = guid, name = name, instrument = inst, fx = fx,
          sfzPath = sfz_path, sfzStatus = sfz_status }
      end
    end
  end
  return { appliedTracks = applied, skippedUntagged = skipped,
    reverbBusName = bus and p.reverbBus.trackName or false, reverbFxLoaded = bus_fx or false }
end

local function render_audio(p)
  local project = check_project(p)
  assert(type(p.fileName) == "string" and p.fileName:match("^[A-Za-z0-9_-]+%.wav$"), "Invalid WAV filename")
  local dir = p.outputDir
  assert(type(dir) == "string" and (dir:match("^/") or dir:match("^[A-Za-z]:[/\\]")) and
    not dir:find("%z"), "Render directory must be absolute")
  for part in dir:gmatch("[^/\\]+") do assert(part ~= "..", "Invalid render directory") end
  local output = dir .. (dir:match("[/\\]$") and "" or "/") .. p.fileName
  local existing = io.open(output, "rb")
  if existing then existing:close(); error("Render output already exists") end
  local bounds = p.bounds or "project"
  local flags = { project = 1, time_selection = 2, bars = 0 }
  assert(flags[bounds], "Invalid render bounds")
  if bounds == "bars" then
    assert(type(p.startBar) == "number" and type(p.endBar) == "number" and
      p.startBar >= 1 and p.endBar >= p.startBar and p.startBar % 1 == 0 and p.endBar % 1 == 0,
      "Invalid render bar range")
  elseif bounds == "time_selection" then
    local sel_start, sel_end = r.GetSet_LoopTimeRange(false, false, 0, 0, false)
    assert(sel_end > sel_start + 1e-6, "Active REAPER time selection is empty")
  else
    assert(r.GetProjectLength(0) > 1e-6, "Active REAPER project has zero length")
  end
  local strings = { RENDER_FILE = dir, RENDER_PATTERN = p.fileName:sub(1, -5),
    RENDER_FORMAT = "evaw", RENDER_FORMAT2 = "" }
  local numbers = { RENDER_BOUNDSFLAG = flags[bounds], RENDER_SETTINGS = 0,
    RENDER_SRATE = p.sampleRate or 48000, RENDER_CHANNELS = p.channels or 2, RENDER_ADDTOPROJ = 0,
    RENDER_TAILFLAG = 0, RENDER_TAILMS = 0, RENDER_NORMALIZE = 0,
    RENDER_STARTPOS = bounds == "bars" and measure_start(p.startBar) or 0,
    RENDER_ENDPOS = bounds == "bars" and measure_start(p.endBar + 1) or 0 }
  local old_strings, old_numbers = {}, {}
  for key in pairs(strings) do
    local ok, value = r.GetSetProjectInfo_String(project, key, "", false)
    assert(ok, "Could not read " .. key)
    old_strings[key] = value
  end
  for key in pairs(numbers) do old_numbers[key] = r.GetSetProjectInfo(project, key, 0, false) end
  local ok, err = pcall(function()
    for key, value in pairs(strings) do
      assert(r.GetSetProjectInfo_String(project, key, value, true), "Could not set " .. key)
    end
    for key, value in pairs(numbers) do r.GetSetProjectInfo(project, key, value, true) end
    -- 42230: Render project, using the most recent render settings, auto-close render dialog.
    r.Main_OnCommand(42230, 0)
  end)
  for key, value in pairs(old_strings) do r.GetSetProjectInfo_String(project, key, value, true) end
  for key, value in pairs(old_numbers) do r.GetSetProjectInfo(project, key, value, true) end
  if not ok then error(err, 0) end
  local file = assert(io.open(output, "rb"), "Rendered WAV was not created")
  local size = file:seek("end")
  file:close()
  assert(size and size > 44, "Rendered WAV is empty")
  return { outputPath = output, sizeBytes = size, sampleRate = numbers.RENDER_SRATE,
    channels = numbers.RENDER_CHANNELS, bounds = bounds }
end

local commands = { get_state = get_state, read_midi = read_midi, sync_tracks = sync_tracks,
  set_mixer = set_mixer, manage_fx = manage_fx, transport = transport,
  scan_fx = scan_fx, apply_fx_chain = apply_fx_chain, render_audio = render_audio }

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
    local read_only = command == "get_state" or command == "read_midi" or command == "scan_fx" or command == "render_audio" or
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
