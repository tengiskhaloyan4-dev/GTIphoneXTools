require 'xcodeproj'
require 'fileutils'

project_path = 'ios/App/App.xcodeproj'
project = Xcodeproj::Project.open(project_path)
app_target = project.targets.find { |target| target.name == 'App' }
abort 'App target not found' unless app_target

native_group = project.main_group.find_subpath('GTINative', true)
native_group.set_path('../../ios-native')
['SharedCommandsPlugin.swift', 'GTBridgeViewController.swift', 'GTBroadcastPickerViewController.swift'].each do |filename|
  ref = native_group.files.find { |file| file.path == filename } || native_group.new_file(filename)
  app_target.source_build_phase.add_file_reference(ref) unless app_target.source_build_phase.files_references.include?(ref)
end

app_target.build_configurations.each do |config|
  config.build_settings['CODE_SIGN_ENTITLEMENTS'] = '../../ios-native/App.entitlements'
end

storyboard = Dir.glob('ios/App/App/**/Main.storyboard').first
abort 'Main.storyboard not found; cannot register shared keyboard plugin' unless storyboard
xml = File.read(storyboard)
match = xml.match(/<viewController\b(?=[^>]*\bcustomClass="CAPBridgeViewController")[^>]*>/)
abort 'Could not find Capacitor root viewController in Main.storyboard' unless match
controller_tag = match[0].dup
controller_tag.sub!(/customClass="[^"]+"/, 'customClass="GTBridgeViewController"')
if controller_tag.match?(/customModule="[^"]+"/)
  controller_tag.sub!(/customModule="[^"]+"/, 'customModule="App"')
else
  controller_tag.sub!(/>\z/, ' customModule="App">')
end
xml.sub!(match[0], controller_tag)
abort 'Failed to register GTBridgeViewController in Main.storyboard' unless xml.include?('customClass="GTBridgeViewController"')
File.write(storyboard, xml)

unless project.targets.any? { |target| target.name == 'GTKeyboard' }
  keyboard = project.new_target(:app_extension, 'GTKeyboard', :ios, '14.0')
  group = project.main_group.new_group('GTKeyboard', '../../ios-keyboard')
  source = group.new_file('KeyboardViewController.swift')
  keyboard.source_build_phase.add_file_reference(source)
  map_resource = group.new_file('GrandMap.jpg')
  keyboard.resources_build_phase.add_file_reference(map_resource)
  keyboard.build_configurations.each do |config|
    config.build_settings['PRODUCT_BUNDLE_IDENTIFIER'] = 'com.gtiphonextools.app.keyboard'
    config.build_settings['PRODUCT_NAME'] = 'GTKeyboard'
    config.build_settings['SWIFT_VERSION'] = '5.0'
    config.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = '14.0'
    config.build_settings['TARGETED_DEVICE_FAMILY'] = '1,2'
    config.build_settings['INFOPLIST_FILE'] = '../../ios-keyboard/Info.plist'
    config.build_settings['GENERATE_INFOPLIST_FILE'] = 'NO'
    config.build_settings['CODE_SIGN_ENTITLEMENTS'] = '../../ios-native/App.entitlements'
    config.build_settings['SKIP_INSTALL'] = 'YES'
    config.build_settings['CODE_SIGNING_ALLOWED'] = 'NO'
  end
  app_target.add_dependency(keyboard)
  embed = app_target.new_copy_files_build_phase('Embed App Extensions')
  embed.dst_subfolder_spec = '13'
  build_file = embed.add_file_reference(keyboard.product_reference, true)
  build_file.settings = { 'ATTRIBUTES' => ['CodeSignOnCopy', 'RemoveHeadersOnCopy'] }
end


# Always include the map in the keyboard extension, including on subsequent builds.
keyboard_target = project.targets.find { |target| target.name == 'GTKeyboard' }
abort 'GTKeyboard target not found after setup' unless keyboard_target

# Re-apply these settings on every run, not only when the extension target is
# first created. Existing projects otherwise keep stale/missing entitlements.
expected_entitlements = '../../ios-native/App.entitlements'
entitlements_file = 'ios-native/App.entitlements'
abort 'App Group entitlements file is missing' unless File.file?(entitlements_file)
entitlements_xml = File.read(entitlements_file)
abort 'Expected App Group identifier is missing from App.entitlements' unless
  entitlements_xml.include?('group.com.gtiphonextools.shared')

keyboard_target.build_configurations.each do |config|
  config.build_settings['PRODUCT_BUNDLE_IDENTIFIER'] = 'com.gtiphonextools.app.keyboard'
  config.build_settings['PRODUCT_NAME'] = 'GTKeyboard'
  config.build_settings['SWIFT_VERSION'] = '5.0'
  config.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = '14.0'
  config.build_settings['TARGETED_DEVICE_FAMILY'] = '1,2'
  config.build_settings['INFOPLIST_FILE'] = '../../ios-keyboard/Info.plist'
  config.build_settings['GENERATE_INFOPLIST_FILE'] = 'NO'
  config.build_settings['CODE_SIGN_ENTITLEMENTS'] = expected_entitlements
  config.build_settings['SKIP_INSTALL'] = 'YES'
  config.build_settings['CODE_SIGNING_ALLOWED'] = 'NO'
end

app_target.build_configurations.each do |config|
  config.build_settings['CODE_SIGN_ENTITLEMENTS'] = expected_entitlements
end

keyboard_group = project.main_group.groups.find { |group| group.name == 'GTKeyboard' }
keyboard_group ||= project.main_group.new_group('GTKeyboard', '../../ios-keyboard')
map_resource = keyboard_group.files.find { |file| File.basename(file.path.to_s) == 'GrandMap.jpg' }
map_resource ||= keyboard_group.new_file('GrandMap.jpg')

unless keyboard_target.resources_build_phase.files_references.include?(map_resource)
  keyboard_target.resources_build_phase.add_file_reference(map_resource)
end

coordinate_resource = keyboard_group.files.find do |file|
  File.basename(file.path.to_s) == 'teleport-coordinates.json'
end
coordinate_resource ||= keyboard_group.new_file('teleport-coordinates.json')

unless keyboard_target.resources_build_phase.files_references.include?(coordinate_resource)
  keyboard_target.resources_build_phase.add_file_reference(coordinate_resource)
end


# Add the ReplayKit Broadcast Upload Extension used by the live chat tracker.
unless project.targets.any? { |target| target.name == 'GTScreenBroadcast' }
  broadcast = project.new_target(:app_extension, 'GTScreenBroadcast', :ios, '14.0')
  group = project.main_group.new_group('GTScreenBroadcast', '../../ios-broadcast')
  source = group.new_file('SampleHandler.swift')
  broadcast.source_build_phase.add_file_reference(source)

  broadcast.build_configurations.each do |config|
    config.build_settings['PRODUCT_BUNDLE_IDENTIFIER'] = 'com.gtiphonextools.app.broadcast'
    config.build_settings['PRODUCT_NAME'] = 'GTScreenBroadcast'
    config.build_settings['SWIFT_VERSION'] = '5.0'
    config.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = '14.0'
    config.build_settings['TARGETED_DEVICE_FAMILY'] = '1,2'
    config.build_settings['INFOPLIST_FILE'] = '../../ios-broadcast/Info.plist'
    config.build_settings['GENERATE_INFOPLIST_FILE'] = 'NO'
    config.build_settings['CODE_SIGN_ENTITLEMENTS'] = '../../ios-native/App.entitlements'
    config.build_settings['APPLICATION_EXTENSION_API_ONLY'] = 'YES'
    config.build_settings['SKIP_INSTALL'] = 'YES'
    config.build_settings['CODE_SIGNING_ALLOWED'] = 'NO'
  end

  app_target.add_dependency(broadcast)
end

broadcast_target = project.targets.find { |target| target.name == 'GTScreenBroadcast' }
abort 'GTScreenBroadcast target not found after setup' unless broadcast_target

broadcast_target.build_configurations.each do |config|
  config.build_settings['PRODUCT_BUNDLE_IDENTIFIER'] = 'com.gtiphonextools.app.broadcast'
  config.build_settings['PRODUCT_NAME'] = 'GTScreenBroadcast'
  config.build_settings['SWIFT_VERSION'] = '5.0'
  config.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = '14.0'
  config.build_settings['TARGETED_DEVICE_FAMILY'] = '1,2'
  config.build_settings['INFOPLIST_FILE'] = '../../ios-broadcast/Info.plist'
  config.build_settings['GENERATE_INFOPLIST_FILE'] = 'NO'
  config.build_settings['CODE_SIGN_ENTITLEMENTS'] = expected_entitlements
  config.build_settings['APPLICATION_EXTENSION_API_ONLY'] = 'YES'
  config.build_settings['SKIP_INSTALL'] = 'YES'
  config.build_settings['CODE_SIGNING_ALLOWED'] = 'NO'
end

# Keep both app extensions in one Embed App Extensions build phase.
embed_phase = app_target.copy_files_build_phases.find { |phase| phase.name == 'Embed App Extensions' }
embed_phase ||= app_target.new_copy_files_build_phase('Embed App Extensions')
embed_phase.dst_subfolder_spec = '13'
unless embed_phase.files_references.include?(broadcast_target.product_reference)
  embedded_broadcast = embed_phase.add_file_reference(broadcast_target.product_reference, true)
  embedded_broadcast.settings = { 'ATTRIBUTES' => ['CodeSignOnCopy', 'RemoveHeadersOnCopy'] }
end

project.save
puts 'GTIphonexTools keyboard extension, shared bridge, and teleport map configured.'
