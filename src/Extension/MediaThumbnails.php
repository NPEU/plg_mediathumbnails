<?php
/**
 * @package     Joomla.Plugin
 * @subpackage  System.MediaThumbnails
 *
 * @copyright   Copyright (C) NPEU 2026.
 * @license     MIT License; see LICENSE.md
 */

namespace NPEU\Plugin\System\MediaThumbnails\Extension;

\defined('_JEXEC') or die;

use Joomla\CMS\Component\ComponentHelper;
use Joomla\CMS\Factory;
use Joomla\CMS\Language\Text;
use Joomla\CMS\MVC\View\GenericDataException;
use Joomla\CMS\Plugin\CMSPlugin;
use Joomla\CMS\Uri\Uri;
use Joomla\Component\Media\Administrator\Provider\ProviderManagerHelperTrait;
use Joomla\Event\Event;
use Joomla\Event\SubscriberInterface;
use Joomla\Filesystem\File;

use Joomla\CMS\Log\Log;


Log::addLogger(
    array('text_file' => 'debug-thumbs.php'),
    Log::ALL,
    array('plg_mediathumbnails') // change to your component/plugin name
);


/**
 * Automatically generate thumbnails for uploaded media.
 */
class MediaThumbnails extends CMSPlugin implements SubscriberInterface
{
    use ProviderManagerHelperTrait;

    protected $autoloadLanguage = true;


    protected $savepath;

    /**
     * An internal flag whether plugin should listen any event.
     *
     * @var bool
     *
     * @since   4.3.0
     */
    protected static $enabled = false;

    /**
     * Constructor
     *
     */
    public function __construct($subject, array $config = [], bool $enabled = true)
    {
        // The above enabled parameter was taken from the Guided Tour plugin but it always seems
        // to be false so I'm not sure where this param is passed from. Overriding it for now.
        $enabled = true;


        #$this->loadLanguage();
        $this->autoloadLanguage = $enabled;
        self::$enabled          = $enabled;

        parent::__construct($subject, $config);
    }

    /**
     * function for getSubscribedEvents : new Joomla 4 feature
     *
     * @return array
     *
     * @since   4.3.0
     */
    public static function getSubscribedEvents(): array
    {
        return self::$enabled ? [
            'onBeforeRender'              => 'onBeforeRender',
            'onContentAfterSave'          => 'onContentAfterSave',
            'onContentBeforeSave'         => 'onContentBeforeSave'
        ] : [];
    }

        /**
     *
     * @param   string  $file  The file to be converted.
     *
     * @return  mixed   The image filename or false on failure
     */
    protected function generateThumbnail($filepath)
    {
        $upload_file_permissions = octdec($this->params->get('upload_file_permissions', false));
        $upload_file_group       = $this->params->get('upload_file_group', false);
        $upload_file_owner       = $this->params->get('upload_file_owner', false);

        // We need to make sure ImageMagick can convert the file to a PDF via a delegate
        // (LibreOffice) but now (as of Dec 2020) the /tmp prvate system file seems to prevent this
        // form generating a PDF first so we need to copy the tmp file to a different temporary
        // folder. I can't see any reason do add in the logic to ONLY do this if it's not a PDF,
        // so it makes sense to me to just make that copy anywyay in all cases.

        if ($upload_file_permissions) {
            chmod($filepath, octdec('770'));
        }

        // Set the file to belong to our preferred group:
        if ($upload_file_group) {
            chgrp($filepath, $upload_file_group);
        }

        // Set the file to belong to our preferred owner:
        if ($upload_file_owner) {
            chown($filepath, $upload_file_owner);
        }

        // We just add .png to the thumbnail filename so we can determine the real filename in the
        // 'Downloads Media Hack' (see elsewhere):
        $img_filepath = $filepath . '.png';

        $thumbsize        = $this->params->get('thumbsize', '1200');

        $imagemagick_path = 'HOME=/tmp convert';

        // ---Imagemagick/Ghostscript now fails with the -colorspace flag in place.
        // I haven't been able to figure out why, so just removing it for now as it still
        // seems to work without it, though the colours aren't great.---
        // UPDATE 20190603 - seems to have been resolved. At least it's working now so
        // reinstating -colorspace to fix colours.
        // Note "-background white -alpha remove -flatten -alpha off" adds a white background.
        //$options  = ' -strip -colorspace rgb -density 300x300 -resize ' . $thumbsize . 'x'. $thumbsize . ' -quality 90 ';
        // At some point some PDF's started to be thumbnailed much darker, so sRGB colourspace:
        $options  = ' -strip -colorspace sRGB -density 300x300 -resize ' . $thumbsize . 'x'. $thumbsize . ' -quality 90 ';
        $cmd      = $imagemagick_path . $options . '"' . $filepath . '[0]" -background white -alpha remove -flatten -alpha off ' . '"' . $img_filepath . '"';
        $output = exec($cmd . ' 2>&1');

        // Did the image get generated?
        if (file_exists($img_filepath)) {
            // Set the file to our preferred permissions:
            if ($upload_file_permissions) {
                chmod($img_filepath, $upload_file_permissions);
            }

            // Set the file to belong to our preferred group:
            if ($upload_file_group) {
                chgrp($img_filepath, $upload_file_group);
            }

            // Set the file to belong to our preferred owner:
            if ($upload_file_owner) {
                chown($img_filepath, $upload_file_owner);
            }

            #rename($img_filepath, $img_filepath . '.preview');
            #return $img_filepath . '.preview';
            return $img_filepath;
        } else {
            return false;
        }
    }

    /**
     * The save event.
     *
     * @param   Event  $event
     *
     * @return  boolean
     */
    public function onContentBeforeSave(Event $event): void
    {
        [$context, $object, $isNew, $data] = array_values($event->getArguments());

        // Check if we're saving an media file:
        if ($context == 'com_media.file') {
            #$media_files_path = ComponentHelper::getParams('com_media')->get('file_path', 'files');
            #$media_images_path = ComponentHelper::getParams('com_media')->get('images_path', 'images');
            #Log::add('media_files_path: ' . $media_files_path, \Joomla\CMS\Log\Log::INFO, 'plg_mediathumbnails');
            #Log::add('media_images_path: ' . $media_images_path, \Joomla\CMS\Log\Log::INFO, 'plg_mediathumbnails');


            // We need to preempt the default upload process, check if an image is created, and
            // return false if it can't be to quit the upload process.
            // However, we need the upload in place before we can do that so it's a bit of a chicken
            // / egg situation.
            // It may be tempting to remove the duplicate code in the onContentAfterSave handler,
            // BUT DON'T - other things may cause the upload to ultimately fail, so we don't want
            // to leave behind the generated image.

            // Here we're prematurely creating the file (prefixed 'tmp.') so that we can generate
            // the thumbnail in order to check for success of thumbnail. Both these files are then
            // deleted so that if anything fails no files are lift behind to cause problems.
            // If everything is ok these files a created again by the normal subsequent processes,
            $tmp_name = 'tmp.' . $object->name;

            // Create the file:
            $adapter = $this->getAdapter($object->adapter);
            $filename = $adapter->createFile($tmp_name, $object->path, $object->data);

            if (!$filename) {
                throw new GenericDataException(Text::_('PLG_SYSTEM_MEDIATHUMBNAILS_ERROR_FILE_CREATE_FAIL'), 100);
                return;
            }

            // Build the adapter-relative path
            $relative_path = trim($object->path, '/');

            if ($relative_path !== '') {
                $relative_path .= '/';
            }

            $relative_path .= $filename;

            // Initialise full path
            $tmp_filepath = null;

            try {
                // Open the file via the adapter
                $resource = $adapter->getResource($relative_path);

                if (is_resource($resource)) {
                    // Extract metadata from the stream
                    $meta = stream_get_meta_data($resource);

                    // This contains the absolute filesystem path
                    $tmp_filepath = $meta['uri'] ?? null;

                    fclose($resource);
                }
            } catch (\Throwable $e) {
                // If adapter does not support getResource or file is missing
                $tmp_filepath = null;
            }

            $this->savepath = dirname($tmp_filepath);

            Log::add('tmp_filepath: ' . $tmp_filepath, \Joomla\CMS\Log\Log::INFO, 'plg_mediathumbnails');

            $mime_type = mime_content_type($tmp_filepath);
            Log::add('mime_type: ' . $mime_type, \Joomla\CMS\Log\Log::INFO, 'plg_mediathumbnails');

            // If this is file is audio, image, video or zip, we're done.
            if (
                strpos($mime_type, 'audio') !== false
             || strpos($mime_type, 'image') !== false
             || strpos($mime_type, 'video') !== false
             || strpos($mime_type, 'zip') !== false
            ) {
                File::delete($tmp_filepath);
                return;
            }

            $img_filepath = $this->generateThumbnail($tmp_filepath);
            #Log::add('img_filepath: ' . $img_filepath, \Joomla\CMS\Log\Log::INFO, 'plg_mediathumbnails');

            // Did the image get generated?
            if (file_exists($img_filepath)) {
                // Looks like it's going to be ok, so delete it (in case something else fails the upload):
                File::delete($img_filepath);
                File::delete($tmp_filepath);
                return;
            } else {
                Log::add('Something went wrong: ' . $tmp_filepath, \Joomla\CMS\Log\Log::INFO, 'plg_mediathumbnails');
                // Something went wrong, reject the the upload and warn the user:
                // (do we really want to rejest the upload???)
                throw new GenericDataException(Text::_('PLG_SYSTEM_MEDIATHUMBNAILS_ERROR_FILE_THUMB_FAIL'), 100);

                return;
            }

        }

        return;
    }

    /**
     *
     * @param   Event  $event
     *
     * @return  void
     */
    public function onContentAfterSave(Event $event): void
    {
        [$context, $object, $isNew] = array_values($event->getArguments());

        // Check if we're saving an media file:
        if ($context == 'com_media.file') {

            #$media_files_path = ComponentHelper::getParams('com_media')->get('file_path', 'files');
            #$root_files_path = JPATH_ROOT .'/' . $media_files_path;

            $tmp_filepath = $this->savepath . '/' . $object->name;
            Log::add('AFTER: tmp_filepath: ' . $tmp_filepath, \Joomla\CMS\Log\Log::INFO, 'plg_mediathumbnails');


            $upload_file_permissions = octdec($this->params->get('upload_file_permissions', false));
            $upload_file_group       = $this->params->get('upload_file_group', false);
            $upload_file_owner       = $this->params->get('upload_file_owner', false);

            #Log::add('File uploaded: ' . $tmp_filepath, \Joomla\CMS\Log\Log::INFO, 'plg_mediathumbnails');
            #Log::add('upload_file_permissions BEFORE chmod: ' . fileperms($tmp_filepath), \Joomla\CMS\Log\Log::INFO, 'plg_mediathumbnails');
            #Log::add('upload_file_permissions: ' . $upload_file_permissions, \Joomla\CMS\Log\Log::INFO, 'plg_mediathumbnails');
            #Log::add('upload_file_group: ' . $upload_file_group, \Joomla\CMS\Log\Log::INFO, 'plg_mediathumbnails');
            #Log::add('upload_file_owner: ' . $upload_file_owner, \Joomla\CMS\Log\Log::INFO, 'plg_mediathumbnails');
            #Log::add('upload_file_permissions BEFORE chmod: ' . fileperms($tmp_filepath), \Joomla\CMS\Log\Log::INFO, 'plg_mediathumbnails');

            // Set the file to our preferred permissions:
            if ($upload_file_permissions) {
                chmod($tmp_filepath, $upload_file_permissions);
            }

            #Log::add('upload_file_permissions AFTER chmod: ' . fileperms($tmp_filepath), \Joomla\CMS\Log\Log::INFO, 'plg_mediathumbnails');

            // Set the file to belong to our preferred group:
            if ($upload_file_group) {
                chgrp($tmp_filepath, $upload_file_group);
            }

            // Set the file to belong to our preferred owner:
            if ($upload_file_owner) {
                chown($tmp_filepath, $upload_file_owner);
            }

            $mime_type = mime_content_type($tmp_filepath);
            Log::add('mime_type: ' . $mime_type, \Joomla\CMS\Log\Log::INFO, 'plg_mediathumbnails');
            // If this is file is audio, image, video or zip, we're done.
            if (
                strpos($mime_type, 'audio') !== false
             || strpos($mime_type, 'image') !== false
             || strpos($mime_type, 'video') !== false
             || strpos($mime_type, 'zip') !== false
            ) {
                return;
            }

            $img_filepath = $this->generateThumbnail($tmp_filepath);

        }

        return;

    }


    /**
     * The delete event.
     *
     * @param   Event  $event
     *
     * @return  void
     */
    // I've disabled this for safety, since we're not working in the same way as the Assets plugin.
    /*public function onContentAfterDelete(Event $event): void
    {
        [$context, $object] = array_values($event->getArguments());

        // Check if we're saving an media file:
        if ($context != 'com_media.file') {
            return;
        }

        $media_files_path = ComponentHelper::getParams('com_media')->get('file_path', 'files');
        $root_files_path = JPATH_ROOT .'/' . $media_files_path;

        $tmp_filepath = $root_files_path . $object->path;

        $preview_file = $tmp_filepath . '.png';
        if (file_exists($preview_file)) {
            File::delete($preview_file);
        }

    }*/



    /**
     * Add CSS and JS.
     */
    public function onBeforeRender(Event $event): void
    {
        $app = Factory::getApplication();
        if (!$app->isClient('administrator')) {
            return; // Only run in admin
        }
        $document = Factory::getDocument();
        $plugin_folder = str_replace(JPATH_ROOT, '', dirname(dirname(__DIR__)));

        #$document->addStyleSheet($plugin_folder . '/css/assets.css');
        $document->addScript($plugin_folder . '/js/mediathumbnails.js');
    }
}